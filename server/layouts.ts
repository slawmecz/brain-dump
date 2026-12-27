import type { Layout } from "../src/core/layout";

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
 * Saves a checked layout as the version after `base` and returns its number, or null when
 * another device saved that version first. Old versions are never changed or removed.
 */
export async function saveLayout(
  db: D1Database,
  user: number,
  base: number,
  layout: Layout,
  at: number,
  restores: number | null = null,
): Promise<number | null> {
  const version = base + 1;
  try {
    await db.batch([
      db
        .prepare(`INSERT INTO layouts (user, version, body, at, restores) VALUES (?, ?, ?, ?, ?)`)
        .bind(user, version, JSON.stringify(layout), at, restores),
      db
        .prepare(`UPDATE users SET layout = ? WHERE id = ? AND layout = ?`)
        .bind(version, user, base),
    ]);
  } catch {
    return null;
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
