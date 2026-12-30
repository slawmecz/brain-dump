import { VERSION_GAP } from "../src/core/sheet";

export interface Cell {
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
  /** From a device: when it was typed by that device's own clock. Not in a reply. */
  typed?: number;
}

export interface Account {
  id: number;
  email: string;
  name: string;
  /** Last change number given out in this account. */
  seq: number;
  /** Current layout version, 0 while there is none. */
  layout: number;
  /** Bytes its notes and layouts take in the database (migrations/0012_stored_bytes.sql). */
  stored: number;
  /** Bytes it may keep, when the owner gave it more than STORED_LIMIT (allowance.ts). */
  room?: number | null;
  /** The Google account it signs in with (see migrations/0010), null until the first sign-in. */
  google?: string | null;
}

/** A cell as the server holds it, with its change number: a later change has a higher one. */
export type Changed = Cell & { seq: number };

export interface SyncReply {
  cursor: number;
  /** With their change numbers, so a device can tell which of two answers is the later one. */
  cells: Changed[];
  more: boolean;
  /** Changes when the database is restored from a backup: devices then send all their notes. */
  epoch: string;
  /** The device was ahead of the database (a restore): it gets everything again. */
  restart?: true;
  layout?: { version: number; data: unknown };
  /** The device holds a newer layout than the database (a restore): it gives it back. */
  layoutAhead?: true;
}

const PAGE_SIZE = 1000;
/** Text one reply carries, besides the note that goes past it: long notes come a few at a time. */
const PAGE_CHARS = 1_000_000;

// The cells arrive as one JSON array (?2), so a sync costs the same few queries however many
// cells it carries. ?1 is the account id. Every statement starts from the JSON and finds rows
// by their keys, so a save reads a few rows per cell however big the account is.

// The time an edit was saved with. SAVE may have moved it, so it is read from the cell when the
// cell holds that edit, which its change number tells.
const SAVED = `
    LEFT JOIN cells AS c ON c.user = ?1
      AND c.page = j.value ->> 'page'
      AND c.row = j.value ->> 'row'
      AND c.col = j.value ->> 'col'
      AND c.seq = (SELECT seq FROM users WHERE id = ?1) + j.key + 1`;
const AT = `coalesce(c.at, j.value ->> 'at')`;

// The history keeps every text. The version just before an edit grows into it only when the
// edit starts with its text (typing on) and came within VERSION_GAP; any other edit is added
// as a version of its own. An edit that was already saved adds nothing. MATERIALIZED keeps the
// edits as the outer loop: with the cell joined in, the planner would read the whole history.
const GROW_VERSION = `
  WITH n AS MATERIALIZED (
    SELECT j.value ->> 'value' AS value, ${AT} AS at,
      (SELECT seq FROM users WHERE id = ?1) + j.key + 1 AS seq,
      (SELECT h.id FROM history AS h
       WHERE h.user = ?1
         AND h.page = j.value ->> 'page'
         AND h.row = j.value ->> 'row'
         AND h.col = j.value ->> 'col'
         AND h.at <= ${AT}
       ORDER BY h.at DESC
       LIMIT 1) AS id
    FROM json_each(?2) AS j${SAVED}
  )
  UPDATE history SET value = n.value, at = n.at, seq = n.seq
  FROM n
  WHERE history.id = n.id
    AND history.at > n.at - ?3
    AND substr(n.value, 1, length(history.value)) = history.value
    AND (history.value <> n.value OR history.at <> n.at)`;

const ADD_VERSION = `
  INSERT INTO history (user, page, row, col, value, at, seq)
  SELECT ?1, j.value ->> 'page', j.value ->> 'row', j.value ->> 'col', j.value ->> 'value',
    ${AT}, (SELECT seq FROM users WHERE id = ?1) + j.key + 1
  FROM json_each(?2) AS j${SAVED}
  WHERE NOT EXISTS (
    SELECT 1 FROM history AS h
    WHERE h.user = ?1
      AND h.page = j.value ->> 'page'
      AND h.row = j.value ->> 'row'
      AND h.col = j.value ->> 'col'
      AND h.at = ${AT}
      AND h.value = j.value ->> 'value')`;

// The later edit wins. Every saved cell gets a new change number.
//
// The times of two texts from one browser can come out in the wrong order: each is set right by
// its own request, and that includes how long the request took to arrive. So a cell keeps which
// browser sent its text (?3, null for the server's own) and when it was typed by that browser's
// clock. A text the same browser typed later is saved as later, a millisecond at least, but
// never past the server's time (?4): then it is compared as any other.
const TYPED_LATER = `cells.session = excluded.session AND cells.typed < excluded.typed
      AND cells.at < ?4`;

const SAVE = `
  INSERT INTO cells (user, page, row, col, value, at, seq, session, typed)
  SELECT ?1, j.value ->> 'page', j.value ->> 'row', j.value ->> 'col', j.value ->> 'value',
    j.value ->> 'at', (SELECT seq FROM users WHERE id = ?1) + j.key + 1, ?3, j.value ->> 'typed'
  FROM json_each(?2) AS j
  WHERE true
  ON CONFLICT (user, page, row, col) DO UPDATE
    SET value = excluded.value, seq = excluded.seq, session = excluded.session,
      typed = excluded.typed,
      at = max(excluded.at, CASE WHEN ${TYPED_LATER} THEN cells.at + 1 ELSE 0 END)
    WHERE excluded.at > cells.at OR (excluded.at = cells.at AND excluded.value <> cells.value)
      OR (${TYPED_LATER})`;

const COUNT = `UPDATE users SET seq = seq + json_array_length(?2) WHERE id = ?1`;

// Cells sent that lost to a later edit: the device gets the value that won. CROSS JOIN keeps
// the JSON as the outer loop, whatever the planner thinks of the table.
const LOST = `
  SELECT c.page, c.row, c.col, c.value, c.at, c.seq
  FROM json_each(?2) AS j
  CROSS JOIN cells AS c ON c.user = ?1
    AND c.page = j.value ->> 'page'
    AND c.row = j.value ->> 'row'
    AND c.col = j.value ->> 'col'
  WHERE c.value <> j.value ->> 'value' OR c.at <> j.value ->> 'at'`;

// Changes after the device's cursor, in order: up to ?3 cells, ending with the one that reaches
// ?4 characters. The running total is taken over the lengths only, then the page is read whole.
const NEWER = `
  SELECT page, row, col, value, at, seq FROM cells
  WHERE user = ?1 AND seq > ?2 AND seq <= (
    SELECT max(seq) FROM (
      SELECT seq, sum(size) OVER (ORDER BY seq ROWS UNBOUNDED PRECEDING) - size AS before
      FROM (
        SELECT seq, length(value) AS size FROM cells
        WHERE user = ?1 AND seq > ?2
        ORDER BY seq
        LIMIT ?3))
    WHERE before < ?4)
  ORDER BY seq`;

const LAYOUT = `SELECT version, body FROM layouts WHERE user = ?1 AND version = ?2`;

// The database's epoch, and the account's own part once it has one.
const EPOCH = `
  SELECT m.value || CASE u.epoch WHEN '' THEN '' ELSE '.' || u.epoch END AS value
  FROM meta AS m, users AS u
  WHERE m.key = 'epoch' AND u.id = ?1`;

// A device ahead of the database: it was put back. Every device of the account starts over,
// also one whose position is below the database's after the first one sent everything again.
const NEW_EPOCH = `UPDATE users SET epoch = lower(hex(randomblob(8))) WHERE id = ?1`;

/** Where cells come from: the browser, as a number from its session, and the server's time. */
export interface Sender {
  session: number;
  time: number;
}

/**
 * Saving cells, `json` being their array: the cells first, then the history, which takes its
 * times from them, then the count. Cells the server writes itself have no sender.
 */
function saving(db: D1Database, user: number, json: string, from?: Sender) {
  return [
    db.prepare(SAVE).bind(user, json, from?.session ?? null, from?.time ?? null),
    db.prepare(GROW_VERSION).bind(user, json, VERSION_GAP),
    db.prepare(ADD_VERSION).bind(user, json),
    db.prepare(COUNT).bind(user, json),
  ];
}

/** Saves cells that the server writes itself, as a device's would be saved. */
export async function save(db: D1Database, user: number, cells: Cell[]): Promise<void> {
  if (cells.length) await db.batch(saving(db, user, JSON.stringify(cells)));
}

/** Saves what a device sends and returns what changed since its cursor, in one batch. */
export async function sync(
  db: D1Database,
  account: Account,
  cells: Cell[],
  cursor: number,
  layoutVersion: number,
  from: Sender,
): Promise<SyncReply> {
  // A cursor past the last change means the database was restored from a backup: start over.
  const restart = cursor > account.seq;
  if (restart) cursor = 0;
  const id = account.id;
  const json = JSON.stringify(cells);
  const statements = restart ? [db.prepare(NEW_EPOCH).bind(id)] : [];
  const epochAt = statements.push(db.prepare(EPOCH).bind(id)) - 1;
  let lostAt = -1;
  if (cells.length) {
    statements.push(...saving(db, id, json, from));
    lostAt = statements.push(db.prepare(LOST).bind(id, json)) - 1;
  }
  const newerAt = statements.push(db.prepare(NEWER).bind(id, cursor, PAGE_SIZE, PAGE_CHARS)) - 1;
  const withLayout = account.layout > layoutVersion;
  if (withLayout) statements.push(db.prepare(LAYOUT).bind(id, account.layout));

  const results = await db.batch(statements);
  const rows = (i: number) => (i < 0 ? [] : ((results[i].results ?? []) as Changed[]));
  const newer = rows(newerAt);

  const out = new Map<string, Changed>();
  for (const { page, row, col, value, at, seq } of [...newer, ...rows(lostAt)]) {
    out.set(`${page}\u001f${row}\u001f${col}`, { page, row, col, value, at, seq });
  }
  // A full page may be the last one; the device then asks once more and gets nothing.
  const chars = newer.reduce((sum, cell) => sum + cell.value.length, 0);
  const reply: SyncReply = {
    cursor: newer.length ? newer[newer.length - 1].seq : cursor,
    cells: [...out.values()],
    more: newer.length === PAGE_SIZE || chars >= PAGE_CHARS,
    epoch: (results[epochAt].results?.[0] as { value: string } | undefined)?.value ?? "",
  };
  if (restart) reply.restart = true;
  if (layoutVersion > account.layout) reply.layoutAhead = true;
  if (withLayout) {
    const found = results[results.length - 1].results?.[0] as
      { version: number; body: string } | undefined;
    if (found) reply.layout = { version: found.version, data: JSON.parse(found.body) };
  }
  return reply;
}
