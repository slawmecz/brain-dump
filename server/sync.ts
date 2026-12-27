export interface Cell {
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
}

export interface Account {
  id: number;
  email: string;
  name: string;
  /** Last change number given out in this account. */
  seq: number;
  /** Current layout version, 0 while there is none. */
  layout: number;
}

export interface SyncReply {
  cursor: number;
  cells: Cell[];
  more: boolean;
  layout?: { version: number; data: unknown };
}

const PAGE_SIZE = 1000;

/** Edits of one cell closer together than this are kept in the history as one version. */
const VERSION_GAP = 10 * 60_000;

// The cells arrive as one JSON array (?2), so a sync costs the same few queries however many
// cells it carries. ?1 is the account id.

const UPDATE_VERSION = `
  UPDATE history SET value = j.value ->> 'value', at = j.value ->> 'at'
  FROM json_each(?2) AS j
  WHERE history.user = ?1
    AND history.page = j.value ->> 'page'
    AND history.row = j.value ->> 'row'
    AND history.col = j.value ->> 'col'
    AND history.at > (j.value ->> 'at') - ?3
    AND history.at <= j.value ->> 'at'`;

const ADD_VERSION = `
  INSERT INTO history (user, page, row, col, value, at)
  SELECT ?1, j.value ->> 'page', j.value ->> 'row', j.value ->> 'col', j.value ->> 'value',
    j.value ->> 'at'
  FROM json_each(?2) AS j
  WHERE NOT EXISTS (
    SELECT 1 FROM history AS h
    WHERE h.user = ?1
      AND h.page = j.value ->> 'page'
      AND h.row = j.value ->> 'row'
      AND h.col = j.value ->> 'col'
      AND h.at > (j.value ->> 'at') - ?3
      AND h.at <= j.value ->> 'at')`;

// The later edit wins. Every saved cell gets a new change number.
const SAVE = `
  INSERT INTO cells (user, page, row, col, value, at, seq)
  SELECT ?1, j.value ->> 'page', j.value ->> 'row', j.value ->> 'col', j.value ->> 'value',
    j.value ->> 'at', (SELECT seq FROM users WHERE id = ?1) + j.key + 1
  FROM json_each(?2) AS j
  WHERE true
  ON CONFLICT (user, page, row, col) DO UPDATE
    SET value = excluded.value, at = excluded.at, seq = excluded.seq
    WHERE excluded.at > cells.at OR (excluded.at = cells.at AND excluded.value <> cells.value)`;

const COUNT = `UPDATE users SET seq = seq + json_array_length(?2) WHERE id = ?1`;

// Cells sent that lost to a later edit: the device gets the value that won.
const LOST = `
  SELECT c.page, c.row, c.col, c.value, c.at, c.seq
  FROM json_each(?2) AS j
  JOIN cells AS c ON c.user = ?1
    AND c.page = j.value ->> 'page'
    AND c.row = j.value ->> 'row'
    AND c.col = j.value ->> 'col'
  WHERE c.value <> j.value ->> 'value' OR c.at <> j.value ->> 'at'`;

const NEWER = `
  SELECT page, row, col, value, at, seq FROM cells
  WHERE user = ?1 AND seq > ?2
  ORDER BY seq
  LIMIT ?3`;

const LAYOUT = `SELECT version, body FROM layouts WHERE user = ?1 AND version = ?2`;

type Row = Cell & { seq: number };

/** Saves what a device sends and returns what changed since its cursor, in one batch. */
export async function sync(
  db: D1Database,
  account: Account,
  cells: Cell[],
  cursor: number,
  layoutVersion: number,
): Promise<SyncReply> {
  // A cursor past the last change means the database was restored from a backup: start over.
  if (cursor > account.seq) cursor = 0;
  const id = account.id;
  const json = JSON.stringify(cells);
  const pushing = cells.length > 0;
  const statements = pushing
    ? [
        db.prepare(UPDATE_VERSION).bind(id, json, VERSION_GAP),
        db.prepare(ADD_VERSION).bind(id, json, VERSION_GAP),
        db.prepare(SAVE).bind(id, json),
        db.prepare(COUNT).bind(id, json),
        db.prepare(LOST).bind(id, json),
      ]
    : [];
  statements.push(db.prepare(NEWER).bind(id, cursor, PAGE_SIZE));
  const withLayout = account.layout > layoutVersion;
  if (withLayout) statements.push(db.prepare(LAYOUT).bind(id, account.layout));

  const results = await db.batch(statements);
  const rows = (i: number) => (results[i].results ?? []) as Row[];
  const newer = rows(pushing ? 5 : 0);
  const lost = pushing ? rows(4) : [];

  const out = new Map<string, Cell>();
  for (const { page, row, col, value, at } of [...newer, ...lost]) {
    out.set(`${page}\u001f${row}\u001f${col}`, { page, row, col, value, at });
  }
  const reply: SyncReply = {
    cursor: newer.length ? newer[newer.length - 1].seq : cursor,
    cells: [...out.values()],
    more: newer.length === PAGE_SIZE,
  };
  if (withLayout) {
    const found = results[results.length - 1].results?.[0] as
      { version: number; body: string } | undefined;
    if (found) reply.layout = { version: found.version, data: JSON.parse(found.body) };
  }
  return reply;
}
