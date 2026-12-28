/** Reading the history back: what changed lately, the versions of one cell, all of it in steps. */

/** Values longer than this are cut in lists; one version can always be read whole. */
const SHOWN = 2000;

/** How much text one step of the whole history carries at most. */
const STEP_CHARS = 2_000_000;

export interface Shown {
  id: number;
  value: string;
  /** The value is longer than shown. */
  cut?: true;
  at: number;
}

export interface Change extends Shown {
  page: string;
  row: string;
  col: string;
  seq: number;
  /** The version just before this one, or null for the first value of the cell. */
  before: Shown | null;
}

export interface Version {
  id: number;
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
  seq: number;
}

const shown = (id: number, value: string, cut: number, at: number): Shown =>
  cut ? { id, value, cut: true, at } : { id, value, at };

// Newest first, by change number, so an edit that arrived late from an offline device shows
// at the top with the time it was typed. The version before is found through the cell's index.
const CHANGES = `
  SELECT h.id, h.page, h.row, h.col, substr(h.value, 1, ?5) AS value,
    length(h.value) > ?5 AS cut, h.at, h.seq, b.id AS b_id,
    substr(b.value, 1, ?5) AS b_value, length(b.value) > ?5 AS b_cut, b.at AS b_at
  FROM history AS h
  LEFT JOIN history AS b ON b.id = (
    SELECT p.id FROM history AS p
    WHERE p.user = h.user AND p.page = h.page AND p.row = h.row AND p.col = h.col
      AND (p.at < h.at OR (p.at = h.at AND p.id < h.id))
    ORDER BY p.at DESC, p.id DESC
    LIMIT 1)
  WHERE h.user = ?1 AND h.seq <= ?2 AND (h.seq < ?2 OR h.id < ?3)
  ORDER BY h.seq DESC, h.id DESC
  LIMIT ?4`;

interface ChangeRow {
  id: number;
  page: string;
  row: string;
  col: string;
  value: string;
  cut: number;
  at: number;
  seq: number;
  b_id: number | null;
  b_value: string | null;
  b_cut: number | null;
  b_at: number | null;
}

/** The latest changes before the given one (change number and version id), newest first. */
export async function changes(
  db: D1Database,
  user: number,
  before: { seq: number; id: number },
  limit: number,
): Promise<{ changes: Change[]; more: boolean }> {
  const { results } = await db
    .prepare(CHANGES)
    .bind(user, before.seq, before.id, limit + 1, SHOWN)
    .all<ChangeRow>();
  return {
    changes: results.slice(0, limit).map((r) => ({
      ...shown(r.id, r.value, r.cut, r.at),
      page: r.page,
      row: r.row,
      col: r.col,
      seq: r.seq,
      before: r.b_id === null ? null : shown(r.b_id, r.b_value!, r.b_cut!, r.b_at!),
    })),
    more: results.length > limit,
  };
}

/** Every version of one cell, newest first. */
export async function versions(
  db: D1Database,
  user: number,
  cell: { page: string; row: string; col: string },
  limit: number,
): Promise<Shown[]> {
  const { results } = await db
    .prepare(
      `SELECT id, substr(value, 1, ?5) AS value, length(value) > ?5 AS cut, at FROM history
       WHERE user = ?1 AND page = ?2 AND row = ?3 AND col = ?4
       ORDER BY at DESC, id DESC
       LIMIT ?6`,
    )
    .bind(user, cell.page, cell.row, cell.col, SHOWN, limit)
    .all<{ id: number; value: string; cut: number; at: number }>();
  return results.map((r) => shown(r.id, r.value, r.cut, r.at));
}

/** One version, whole. */
export function version(db: D1Database, user: number, id: number): Promise<Version | null> {
  return db
    .prepare(`SELECT id, page, row, col, value, at, seq FROM history WHERE id = ?1 AND user = ?2`)
    .bind(id, user)
    .first<Version>();
}

const AFTER = `
  FROM history
  WHERE user = ?1 AND seq >= ?2 AND (seq > ?2 OR id > ?3)
  ORDER BY seq, id
  LIMIT ?4`;

/**
 * The whole history in change order, a step at a time, for an export or a full copy on a
 * device. A step stops early when it holds a lot of text, but always carries one version.
 */
export async function historyAfter(
  db: D1Database,
  user: number,
  after: { seq: number; id: number },
  limit: number,
): Promise<{ versions: Version[]; more: boolean }> {
  const where = [user, after.seq, after.id];
  const { results: sizes } = await db
    .prepare(`SELECT length(value) AS size ${AFTER}`)
    .bind(...where, limit + 1)
    .all<{ size: number }>();
  let fits = 0;
  for (let total = 0; fits < Math.min(sizes.length, limit); fits++) {
    total += sizes[fits].size;
    if (fits && total > STEP_CHARS) break;
  }
  const { results } = fits
    ? await db
        .prepare(`SELECT id, page, row, col, value, at, seq ${AFTER}`)
        .bind(...where, fits)
        .all<Version>()
    : { results: [] };
  return { versions: results, more: sizes.length > fits };
}
