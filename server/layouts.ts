import { hiddenParts, type Layout } from "../src/core/layout";

export async function layoutVersion(
  db: D1Database,
  user: number,
  version: number,
): Promise<Layout | null> {
  if (version < 1) return null;
  const body = await db
    .prepare(`SELECT body FROM layouts WHERE user = ? AND version = ?`)
    .bind(user, version)
    .first<string>("body");
  return body ? (JSON.parse(body) as Layout) : null;
}

/**
 * Saves a checked layout as the version after `base` (or as `version`) and returns its number,
 * or null when another device changed the layout first. Old versions are never changed or
 * removed, and nothing is saved unless the account is still at `base`.
 */
export async function saveLayout(
  db: D1Database,
  user: number,
  base: number,
  layout: Layout,
  at: number,
  restores: number | null = null,
  version = base + 1,
): Promise<number | null> {
  try {
    const [, moved] = await db.batch([
      db
        .prepare(
          `INSERT INTO layouts (user, version, body, at, restores)
           SELECT ?1, ?2, ?3, ?4, ?5 FROM users WHERE id = ?1 AND layout = ?6`,
        )
        .bind(user, version, JSON.stringify(layout), at, restores, base),
      db
        .prepare(`UPDATE users SET layout = ?2 WHERE id = ?1 AND layout = ?3`)
        .bind(user, version, base),
    ]);
    if (!moved.meta.changes) return null;
  } catch (e) {
    // Another device saved this version first. Anything else (the day's writes used up, a full
    // database) is an error that trying again won't fix.
    if (/a saved layout never changes|UNIQUE constraint/.test(String(e))) return null;
    throw e;
  }
  return version;
}

/**
 * The layout from before the change that made `version`, and the version it is, or null when
 * nothing came before. A version that took back a change counts as the one it brought back.
 */
export async function undoTarget(
  db: D1Database,
  user: number,
  version: number,
): Promise<{ layout: unknown; restores: number } | null> {
  const row = await db
    .prepare(
      `SELECT t.body, coalesce(t.restores, t.version) AS restores
       FROM layouts AS c
       JOIN layouts AS t ON t.user = c.user AND t.version = coalesce(c.restores, c.version) - 1
       WHERE c.user = ? AND c.version = ?`,
    )
    .bind(user, version)
    .first<{ body: string; restores: number }>();
  return row ? { layout: JSON.parse(row.body), restores: row.restores } : null;
}

export interface SavedLayout {
  version: number;
  at: number;
  /** Set when the version took back a change: the version it brought back. */
  restores: number | null;
  layout: unknown;
}

/**
 * Saved layouts before `before`, newest first, and the one just before the last of them: what
 * a version changed can only be told next to the version it replaced.
 */
export async function layoutsBefore(
  db: D1Database,
  user: number,
  before: number,
  limit: number,
): Promise<{ layouts: SavedLayout[]; more: boolean; older: SavedLayout | null }> {
  const { results } = await db
    .prepare(
      `SELECT version, at, restores, body FROM layouts
       WHERE user = ?1 AND version < ?2
       ORDER BY version DESC
       LIMIT ?3`,
    )
    .bind(user, before, limit + 1)
    .all<{ version: number; at: number; restores: number | null; body: string }>();
  const saved = results.map(({ body, ...rest }) => ({ ...rest, layout: JSON.parse(body) }));
  return {
    layouts: saved.slice(0, limit),
    more: saved.length > limit,
    older: saved[limit] ?? null,
  };
}

export interface Hidden {
  /** The tab's title. */
  page: string;
  /** The column's label, when only a column was hidden. */
  column?: string;
  /** Cells with text in it, which stay stored. */
  notes: number;
}

/** Tabs and columns `after` no longer shows that hold notes, so the owner can be told. */
export async function hiddenNotes(
  db: D1Database,
  user: number,
  before: Layout | null,
  after: Layout,
): Promise<Hidden[]> {
  const parts = before ? hiddenParts(before, after) : [];
  if (!parts.length) return [];
  // One count per tab and column. A ledger keeps a field's money in columns like "2027-03:in".
  const pages = [...new Set(parts.map((part) => part.split("/")[0]))];
  const counts = await db.batch<{ col: string; n: number }>(
    pages.map((page) =>
      db
        .prepare(
          `SELECT col, count(*) AS n FROM cells
           WHERE user = ? AND page = ? AND value <> ''
           GROUP BY col`,
        )
        .bind(user, page),
    ),
  );
  return parts.flatMap((part) => {
    const [id, col] = part.split("/");
    const notes = counts[pages.indexOf(id)].results
      .filter((c) => col === undefined || c.col === col || c.col.endsWith(`:${col}`))
      .reduce((sum, c) => sum + c.n, 0);
    if (!notes) return [];
    const page = before!.pages.find((p) => p.id === id)!;
    if (col === undefined) return [{ page: page.title, notes }];
    const fields = [
      ...("fields" in page ? page.fields : []),
      ...(page.kind === "list" ? (page.monthFields ?? []) : []),
    ];
    return [{ page: page.title, column: fields.find((f) => f.id === col)?.label ?? col, notes }];
  });
}
