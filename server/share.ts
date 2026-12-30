// Read-only links to one project. Whoever has a link reads that project as it is now, and
// nothing else of the account: not the to-do list, not other projects, not the history.

import type { Layout } from "../src/core/layout";
import { sharedView, type SharedProject } from "../src/core/share";
import { newToken, sha256 } from "./tokens";

/** Links an account may have switched on at a time. */
export const LIVE_LINKS = 10;

/**
 * Loads of all of an account's links together in a day (UTC). A reader opens a page now and
 * then; a flood stops here, before it reads the whole project too many times.
 */
export const DAILY_LOADS = 300;

export interface Link {
  /** The SHA-256 of the key: what the owner's list and "switch off" go by. */
  id: string;
  page: string;
  label: string;
  made: number;
  revoked: number | null;
  /** The last day (UTC) it was opened, "" before the first time. */
  opened: string;
}

const today = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The account's layout as it is now. */
async function currentLayout(db: D1Database, user: number): Promise<Layout | null> {
  const body = await db
    .prepare(
      `SELECT l.body FROM users AS u JOIN layouts AS l ON l.user = u.id AND l.version = u.layout
       WHERE u.id = ?`,
    )
    .bind(user)
    .first<string>("body");
  return body ? (JSON.parse(body) as Layout) : null;
}

const sharable = (layout: Layout | null, page: string) =>
  layout?.pages.some((p) => p.id === page && p.kind === "project" && !p.hidden) ?? false;

/**
 * Makes a link to one of the account's shown projects. The key is in the answer only: the
 * server keeps its SHA-256.
 */
export async function makeLink(
  db: D1Database,
  user: number,
  page: string,
  label: string,
  time: number,
): Promise<{ key: string; link: Link } | "not a project" | "too many"> {
  if (!sharable(await currentLayout(db, user), page)) return "not a project";
  // 128 random bits: no easier to guess, and a link short enough to send.
  const key = newToken(16);
  const id = await sha256(key);
  // Counted in the same statement, so two made at once can't pass the limit together.
  const made = await db
    .prepare(
      `INSERT INTO share_links (hash, user, page, label, made)
       SELECT ?1, ?2, ?3, ?4, ?5
       WHERE (SELECT count(*) FROM share_links WHERE user = ?2 AND revoked IS NULL) < ?6`,
    )
    .bind(id, user, page, label, time, LIVE_LINKS)
    .run();
  if (!made.meta.changes) return "too many";
  return { key, link: { id, page, label, made: time, revoked: null, opened: "" } };
}

export async function listLinks(db: D1Database, user: number): Promise<Link[]> {
  const { results } = await db
    .prepare(
      `SELECT hash AS id, page, label, made, revoked, day AS opened FROM share_links
       WHERE user = ? ORDER BY made DESC`,
    )
    .bind(user)
    .all<Link>();
  return results;
}

/** Switches one of the account's links off for good; false when it has no such live link. */
export async function switchOff(db: D1Database, user: number, id: string, time: number) {
  const done = await db
    .prepare(`UPDATE share_links SET revoked = ? WHERE hash = ? AND user = ? AND revoked IS NULL`)
    .bind(time, id, user)
    .run();
  return done.meta.changes > 0;
}

/**
 * What a link shows, counted against its day's loads. A key that is unknown, switched off or
 * for a project now hidden or gone gets one and the same answer, and a wrong key writes nothing.
 */
export async function openLink(
  db: D1Database,
  key: string,
  time: number,
): Promise<SharedProject | "not found" | "busy"> {
  // Keys have 22 characters, or 43 in links made before they were made shorter.
  if (!/^([\w-]{22}|[\w-]{43})$/.test(key)) return "not found";
  const hash = await sha256(key);
  const day = today(time);
  const link = await db
    .prepare(
      `UPDATE share_links SET day = ?2, loads = CASE WHEN day = ?2 THEN loads + 1 ELSE 1 END
       WHERE hash = ?1 AND revoked IS NULL
         AND (SELECT coalesce(sum(o.loads), 0) FROM share_links AS o
              WHERE o.user = share_links.user AND o.day = ?2) < ?3
       RETURNING user, page`,
    )
    .bind(hash, day, DAILY_LOADS)
    .first<{ user: number; page: string }>();
  if (!link) {
    const live = await db
      .prepare(`SELECT 1 AS live FROM share_links WHERE hash = ? AND revoked IS NULL`)
      .bind(hash)
      .first("live");
    return live ? "busy" : "not found";
  }
  // The account comes from the link, never from the request.
  const layout = await currentLayout(db, link.user);
  if (!layout || !sharable(layout, link.page)) return "not found";
  const { results } = await db
    .prepare(
      `SELECT row, col, value FROM cells WHERE user = ? AND page = ? AND value <> ''
       ORDER BY row, col`,
    )
    .bind(link.user, link.page)
    .all<{ row: string; col: string; value: string }>();
  return sharedView(layout, link.page, results) ?? "not found";
}
