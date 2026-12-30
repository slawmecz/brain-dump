import { hiddenParts, inPart, keepNumbers, numbersOf, type Layout } from "../src/core/layout";
import { isStarterCell, paperRows, starterCells } from "../src/core/starters";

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
 * Saves a checked layout as the version after `base` (or as `version`) and returns its number
 * and the layout as saved, or null when another device changed the layout first. Old versions
 * are never changed or removed, and nothing is saved unless the account is still at `base`.
 */
export async function saveLayout(
  db: D1Database,
  user: number,
  base: number,
  next: Layout,
  at: number,
  restores: number | null = null,
  version = base + 1,
): Promise<{ version: number; layout: Layout } | null> {
  let layout = next;
  // Numbers already typed are read as they were typed, whatever language the notebook takes.
  // One with nothing written yet, such as a new one started again, reads them in the new one.
  // A layout given back after the database was put back is one this server saved: it stays so.
  const before = version === base + 1 ? await layoutVersion(db, user, base) : null;
  if (before) {
    const kept = keepNumbers(before, next);
    if (numbersOf(kept) === numbersOf(next) || (await holdsNotes(db, user))) layout = kept;
  }
  const saved = await insert(db, user, base, at, [{ version, layout, restores }]);
  return saved ? { version, layout } : null;
}

/**
 * After the database was put back: keeps the layout a device gave back under its own number,
 * then the account's current one again as the newest, so that one stays and the device's can be
 * brought back. Returns the newest number, or null when another device changed the layout first.
 */
export async function keepBoth(
  db: D1Database,
  user: number,
  base: number,
  current: Layout,
  given: Layout,
  version: number,
  at: number,
): Promise<number | null> {
  const rows = [
    { version, layout: given, restores: null },
    { version: version + 1, layout: current, restores: base },
  ];
  return (await insert(db, user, base, at, rows)) ? version + 1 : null;
}

/** Saves the versions in one go and moves the account to the last, unless it moved on first. */
async function insert(
  db: D1Database,
  user: number,
  base: number,
  at: number,
  rows: { version: number; layout: Layout; restores: number | null }[],
): Promise<boolean> {
  const add = db.prepare(
    `INSERT INTO layouts (user, version, body, at, restores)
     SELECT ?1, ?2, ?3, ?4, ?5 FROM users WHERE id = ?1 AND layout = ?6`,
  );
  const last = rows[rows.length - 1].version;
  try {
    const done = await db.batch([
      ...rows.map((r) => add.bind(user, r.version, JSON.stringify(r.layout), at, r.restores, base)),
      db
        .prepare(`UPDATE users SET layout = ?2 WHERE id = ?1 AND layout = ?3`)
        .bind(user, last, base),
    ]);
    return done[done.length - 1].meta.changes > 0;
  } catch (e) {
    // Another device saved this version first. Anything else (the day's writes used up, a full
    // database) is an error that trying again won't fix.
    if (/a saved layout never changes|UNIQUE constraint/.test(String(e))) return false;
    throw e;
  }
}

// Cells of the paper calendar's starter rows, in both languages.
const STARTER_CELLS = (["pl", "en"] as const).flatMap((l) => starterCells(paperRows(l))).length;

/** Whether the account holds notes, besides the rows a new paper calendar starts with. */
export async function holdsNotes(db: D1Database, user: number): Promise<boolean> {
  // More cells than the starter rows have would hold a note anyway.
  const { results } = await db
    .prepare(`SELECT page, row, col, value FROM cells WHERE user = ? AND value <> '' LIMIT ?`)
    .bind(user, STARTER_CELLS + 1)
    .all<{ page: string; row: string; col: string; value: string }>();
  return results.some((c) => !isStarterCell(c.page, c.row, c.col, c.value));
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
  /** The section's title, when only a section of a project, or one of its columns, was hidden. */
  section?: string;
  /** The column's label, when only a column was hidden. */
  column?: string;
  /** Cells with text in it, which stay stored. */
  notes: number;
}

/** Parts `after` no longer shows that hold notes, so the owner can be told. */
export async function hiddenNotes(
  db: D1Database,
  user: number,
  before: Layout | null,
  after: Layout,
): Promise<Hidden[]> {
  const parts = before ? hiddenParts(before, after) : [];
  if (!parts.length) return [];
  // One count per tab, by column and by what comes before "/" in the row: a project's section.
  const pages = [...new Set(parts.map((part) => part.page))];
  const counts = await db.batch<{ section: string; col: string; n: number }>(
    pages.map((page) =>
      db
        .prepare(
          `SELECT substr(row, 1, instr(row, '/')) AS section, col, count(*) AS n FROM cells
           WHERE user = ? AND page = ? AND value <> ''
           GROUP BY section, col`,
        )
        .bind(user, page),
    ),
  );
  return parts.flatMap((part) => {
    const notes = counts[pages.indexOf(part.page)].results
      .filter((c) => inPart(part, c.section, c.col))
      .reduce((sum, c) => sum + c.n, 0);
    if (!notes) return [];
    const page = before!.pages.find((p) => p.id === part.page)!;
    if (page.kind === "project") {
      const section = page.sections.find((s) =>
        part.journal ? s.kind === "journal" : s.id === part.section,
      );
      const field = section?.fields?.find((f) => f.id === part.column);
      return [
        {
          page: page.title,
          ...(section && (part.section || field) ? { section: section.title } : {}),
          ...(part.column ? { column: field?.label ?? part.column } : {}),
          notes,
        },
      ];
    }
    if (!part.column) return [{ page: page.title, notes }];
    const fields = [
      ...("fields" in page ? page.fields : []),
      ...(page.kind === "list" ? (page.monthFields ?? []) : []),
    ];
    const column = fields.find((f) => f.id === part.column)?.label ?? part.column;
    return [{ page: page.title, column, notes }];
  });
}
