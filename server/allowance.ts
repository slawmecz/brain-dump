// What one account may save: so much a day, so that it can't use up the database's daily writes
// for every account, and so much in all, because nothing is ever deleted.

/**
 * New versions of notes an account may save in a day (UTC). A version writes about 7 rows, so
 * about 21,000 in all: four accounts at their limit still fit in the 100,000 a free database
 * writes in a day.
 */
export const DAILY_VERSIONS = 3000;

/** Layouts an account may save in a day. */
export const DAILY_LAYOUTS = 200;

/**
 * Bytes an account may keep in the database: the history of its notes, their current text and
 * its layouts, counted as migrations/0012_stored_bytes.sql says. Years of daily notes, and three
 * accounts at the limit fit in a free database (500 MB).
 */
export const STORED_LIMIT = 150_000_000;

/** True when an account keeps as much as it may: STORED_LIMIT, or the room the owner gave it. */
export const noRoom = (account: { stored: number; room?: number | null }) =>
  account.stored >= (account.room ?? STORED_LIMIT);

const today = (time: number) => new Date(time).toISOString().slice(0, 10);

// The cells the history doesn't hold yet, as ADD_VERSION in sync.ts finds them, so a device
// that sends all its notes again after a restore is not held back by what the server has.
const NEW_VERSIONS = `
  SELECT count(*) AS n FROM json_each(?3) AS j
  WHERE NOT EXISTS (
    SELECT 1 FROM history AS h
    WHERE h.user = ?1
      AND h.page = j.value ->> 'page'
      AND h.row = j.value ->> 'row'
      AND h.col = j.value ->> 'col'
      AND h.at = j.value ->> 'at'
      AND h.value = j.value ->> 'value')`;

const TAKE_VERSIONS = `
  INSERT INTO saves (user, day, versions)
  SELECT ?1, ?2, n FROM (${NEW_VERSIONS})
  WHERE n <= ?4
  ON CONFLICT (user, day) DO UPDATE SET versions = versions + excluded.versions
    WHERE versions + excluded.versions <= ?4
  RETURNING versions`;

const GIVE_VERSIONS = `
  UPDATE saves SET versions = max(0, versions - (${NEW_VERSIONS}))
  WHERE user = ?1 AND day = ?2`;

const TAKE_LAYOUT = `
  INSERT INTO saves (user, day, layouts) VALUES (?1, ?2, 1)
  ON CONFLICT (user, day) DO UPDATE SET layouts = layouts + 1 WHERE layouts < ?3
  RETURNING layouts`;

/**
 * Counts the new versions among `cells` against today's allowance, in one statement, so that
 * requests sent at the same time can't go over it together. False when they don't fit: then
 * none of them may be saved. (A device then sends fewer at a time, so what fits goes out.)
 */
export async function takeVersions(
  db: D1Database,
  user: number,
  cells: object[],
  time: number,
): Promise<boolean> {
  const taken = await db
    .prepare(TAKE_VERSIONS)
    .bind(user, today(time), JSON.stringify(cells), DAILY_VERSIONS)
    .first();
  return taken !== null;
}

/**
 * Gives back what takeVersions counted for `cells` that were not saved after all. Only the cells
 * the history still lacks count, so a save that went through but answered with an error gives
 * nothing back.
 */
export async function giveVersions(
  db: D1Database,
  user: number,
  cells: object[],
  time: number,
): Promise<void> {
  await db.prepare(GIVE_VERSIONS).bind(user, today(time), JSON.stringify(cells)).run();
}

/** Counts a saved layout against today's allowance; false when the day's are used up. */
export async function takeLayout(db: D1Database, user: number, time: number): Promise<boolean> {
  const taken = await db.prepare(TAKE_LAYOUT).bind(user, today(time), DAILY_LAYOUTS).first();
  return taken !== null;
}
