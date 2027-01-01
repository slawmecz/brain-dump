import * as v from "valibot";
import { HOURS } from "../src/core/desk";
import type { Layout } from "../src/core/layout";
import { noRoom, takeVersions } from "./allowance";
import { layoutVersion } from "./layouts";
import { save, type Account, type Cell } from "./sync";

// Hours from Clockify, read with the account's own API key. The key never leaves the server,
// and nothing is ever written to Clockify.

const API = "https://api.clockify.me/api/v1";

/** One GET from Clockify's API. The tests give their own. */
export type ClockifyGet = (path: string, key: string) => Promise<Response>;

export const clockifyGet: ClockifyGet = (path, key) =>
  fetch(API + path, { headers: { "X-Api-Key": key }, signal: AbortSignal.timeout(5000) });

/** A free Clockify workspace answers 30 requests an hour in all; hours are read every 5 minutes. */
export const CHECK_EVERY = 5 * 60_000;

/** The days whose hours each reading writes, today included. */
export const DAYS = 35;

/** Entries asked for at once; a full page is followed by the next one, four pages at most. */
const PAGE = 500;

/** The workspace's list of projects is asked for again after this long. */
const LIST_KEPT = 10 * 60_000;

const DAY = 86_400_000;

/** What went wrong the last time: refused (the key), busy (too many requests), failed. */
export type Problem = "refused" | "busy" | "failed" | "full" | "many";

const User = v.object({
  id: v.string(),
  name: v.string(),
  activeWorkspace: v.string(),
  settings: v.object({ timeZone: v.string() }),
});

const Entries = v.array(
  v.object({
    projectId: v.nullish(v.string()),
    type: v.nullish(v.string()),
    timeInterval: v.object({ start: v.string(), end: v.nullish(v.string()) }),
  }),
);
type Entry = v.InferOutput<typeof Entries>[number];

const Projects = v.array(v.object({ id: v.string(), name: v.string() }));
export type ClockifyProject = v.InferOutput<typeof Projects>[number];

/** Clockify's answer as JSON, or what went wrong. */
async function ask(get: ClockifyGet, path: string, key: string): Promise<unknown> {
  let res: Response;
  try {
    res = await get(path, key);
  } catch {
    return { problem: "failed" };
  }
  if (res.status === 401 || res.status === 403) return { problem: "refused" };
  if (res.status === 429) return { problem: "busy" };
  if (!res.ok) return { problem: "failed" };
  return res.json().catch(() => ({ problem: "failed" }));
}

const problemOf = (answer: unknown): Problem | null =>
  answer && typeof answer === "object" && "problem" in answer ? (answer.problem as Problem) : null;

/** The day of `time` in a time zone, as "2026-12-29". */
export function dayIn(zone: string, time: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(time);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The day `n` days after `day`. */
const after = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** A time as Clockify reads it: "2026-12-29T21:30:00Z". */
const iso = (time: number) => new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");

/** "2:05" for 125 minutes, which the journal reads as hours. */
export const clock = (minutes: number) =>
  `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

/** Hours as `clock` writes them; anything else in the column was typed. */
const CLOCK = /^\d+:\d{2}$/;

/** Each shown project that takes its hours from Clockify, with the Clockify project. */
export function linked(layout: Layout): { page: string; clockify: string; starts: string }[] {
  return layout.pages.flatMap((page) => {
    if (page.kind !== "project" || page.hidden || !page.clockify) return [];
    const journal = page.sections.find((s) => s.kind === "journal" && !s.hidden);
    return journal?.fields?.some((f) => f.id === HOURS && f.type === "number")
      ? [{ page: page.id, clockify: page.clockify, starts: page.starts ?? "" }]
      : [];
  });
}

/**
 * Minutes of work per Clockify project and day: finished entries only, breaks and time off
 * left out, each on the day it started in the person's time zone.
 */
export function minutesByDay(entries: Entry[], zone: string): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const { projectId, type, timeInterval } of entries) {
    if (!projectId || !timeInterval.end || (type && type !== "REGULAR")) continue;
    const start = Date.parse(timeInterval.start);
    const time = Date.parse(timeInterval.end) - start;
    if (!(time > 0)) continue;
    const days = out.get(projectId) ?? new Map<string, number>();
    const day = dayIn(zone, start);
    days.set(day, (days.get(day) ?? 0) + time);
    out.set(projectId, days);
  }
  for (const days of out.values()) {
    for (const [day, time] of days) days.set(day, Math.round(time / 60_000));
  }
  return out;
}

// Keys are kept sealed with AES-GCM under CLOCKIFY_SECRET, as "v1.<iv>.<sealed>" in base64url,
// so the database alone, or a copy of it, gives nobody a key.
const SEALED = "v1.";

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const bytesOf = (base64: string) =>
  Uint8Array.from(atob(base64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** The AES key of the secret; null when the secret is not set or not 32 bytes in base64. */
async function cipher(secret: string | undefined): Promise<CryptoKey | null> {
  if (!secret) return null;
  try {
    const raw = bytesOf(secret);
    if (raw.length === 32) {
      return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    }
  } catch {
    // Not base64.
  }
  // Set but of no use: keys can't be kept, and the log says why (never the secret).
  console.error("CLOCKIFY_SECRET can't be read: it takes 32 bytes in base64");
  return null;
}

/** A key as the table keeps it; null without a secret, and then no key is kept. */
export async function seal(key: string, secret: string | undefined): Promise<string | null> {
  const aes = await cipher(secret);
  if (!aes) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    aes,
    new TextEncoder().encode(key),
  );
  return `${SEALED}${base64url(iv)}.${base64url(new Uint8Array(sealed))}`;
}

/** The key in a sealed value; null when the secret is another one or gone, or the value damaged. */
export async function unseal(stored: string, secret: string | undefined): Promise<string | null> {
  const aes = await cipher(secret);
  const [iv, sealed] = stored.slice(SEALED.length).split(".");
  if (!aes || !stored.startsWith(SEALED) || !sealed) return null;
  try {
    const key = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytesOf(iv) },
      aes,
      bytesOf(sealed),
    );
    return new TextDecoder().decode(key);
  } catch {
    return null;
  }
}

const SEAL_PLAIN = `UPDATE clockify SET key = ?2 WHERE user = ?1 AND key = ?3`;

/**
 * The key in an account's row, or null when it can't be opened. A key from before they were
 * sealed is there as typed: it still works, and is sealed now when there is a secret.
 */
async function keyOf(
  db: D1Database,
  user: number,
  stored: string,
  secret: string | undefined,
): Promise<string | null> {
  if (stored.startsWith(SEALED)) return unseal(stored, secret);
  try {
    const sealed = await seal(stored, secret);
    if (sealed) await db.prepare(SEAL_PLAIN).bind(user, sealed, stored).run();
  } catch (e) {
    // The key works as it is, and the next reading tries to seal it again.
    console.error(e);
  }
  return stored;
}

const CONNECT = `
  INSERT INTO clockify (user, key, workspace, person, zone, name) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
  ON CONFLICT (user) DO UPDATE SET key = excluded.key, workspace = excluded.workspace,
    person = excluded.person, zone = excluded.zone, name = excluded.name, checked = 0,
    problem = '', projects = '[]', listed = 0`;

/**
 * Checks a key with Clockify and keeps it for the account, as `sealed`: the Clockify user's
 * name, or why not.
 */
export async function connect(
  db: D1Database,
  user: number,
  key: string,
  sealed: string,
  get: ClockifyGet,
): Promise<{ name: string } | { problem: Problem }> {
  const answer = await ask(get, "/user", key);
  const problem = problemOf(answer);
  if (problem) return { problem };
  const parsed = v.safeParse(User, answer);
  if (!parsed.success) return { problem: "failed" };
  const { id, name, activeWorkspace, settings } = parsed.output;
  try {
    dayIn(settings.timeZone, 0);
  } catch {
    return { problem: "failed" };
  }
  await db.prepare(CONNECT).bind(user, sealed, activeWorkspace, id, settings.timeZone, name).run();
  return { name };
}

/** Whether the account reads its hours from Clockify, as the app may see it: never the key. */
export function connection(db: D1Database, user: number) {
  return db
    .prepare(`SELECT name, checked, problem FROM clockify WHERE user = ?`)
    .bind(user)
    .first<{ name: string; checked: number; problem: string }>();
}

export async function disconnect(db: D1Database, user: number): Promise<void> {
  await db.prepare(`DELETE FROM clockify WHERE user = ?`).bind(user).run();
}

/** The workspace's projects, kept a few minutes; null without a key. */
export async function projects(
  db: D1Database,
  user: number,
  get: ClockifyGet,
  time: number,
  secret: string | undefined,
): Promise<ClockifyProject[] | { problem: Problem } | null> {
  const row = await db
    .prepare(`SELECT key, workspace, projects, listed FROM clockify WHERE user = ?`)
    .bind(user)
    .first<{ key: string; workspace: string; projects: string; listed: number }>();
  if (!row) return null;
  if (row.listed > time - LIST_KEPT) return JSON.parse(row.projects) as ClockifyProject[];
  const key = await keyOf(db, user, row.key, secret);
  if (key === null) return { problem: "refused" };
  const path = `/workspaces/${encodeURIComponent(row.workspace)}/projects?archived=false&page-size=500`;
  const answer = await ask(get, path, key);
  const parsed = v.safeParse(Projects, answer);
  if (!parsed.success) return { problem: problemOf(answer) ?? "failed" };
  const list = parsed.output
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  await db
    .prepare(`UPDATE clockify SET projects = ?2, listed = ?3 WHERE user = ?1`)
    .bind(user, JSON.stringify(list), time)
    .run();
  return list;
}

// The next reading of an account's hours, unless it was read in the last ?3 ms. One statement,
// so two devices syncing at once can't both ask Clockify.
const CLAIM = `
  UPDATE clockify SET checked = ?2 WHERE user = ?1 AND checked <= ?2 - ?3
  RETURNING key, workspace, person, zone`;

const HOURS_NOW = `
  SELECT page, row, value FROM cells
  WHERE user = ?1 AND col = ?2 AND row BETWEEN ?3 AND ?4
    AND page IN (SELECT value FROM json_each(?5))`;

/**
 * Writes the hours of the last DAYS days into the journal of each project that takes them from
 * Clockify, when it is time to read them again: only the days whose hours changed, as notes
 * with their history, so every device, copy and link shows them like typed ones.
 */
export async function readHours(
  db: D1Database,
  account: Account,
  get: ClockifyGet,
  time: number,
  secret: string | undefined,
): Promise<void> {
  const claimed = await db
    .prepare(CLAIM)
    .bind(account.id, time, CHECK_EVERY)
    .first<{ key: string; workspace: string; person: string; zone: string }>();
  if (!claimed) return;
  // A key that can't be opened is like one Clockify refuses: the account has to give it again.
  const key = await keyOf(db, account.id, claimed.key, secret);
  if (key === null) return note(db, account.id, "refused");
  const layout = await layoutVersion(db, account.id, account.layout);
  const links = layout ? linked(layout) : [];
  if (!links.length) return;

  const { workspace, person, zone } = claimed;
  const today = dayIn(zone, time);
  const first = after(today, 1 - DAYS);
  // A day more than the days written, so the first of them is read whole in any time zone.
  // No end: Clockify reads it in the person's time zone, which left out the last hours of work.
  const since = iso(time - (DAYS + 1) * DAY);
  const entries: Entry[] = [];
  let whole = false;
  for (let page = 1; page <= 4 && !whole; page++) {
    const path =
      `/workspaces/${encodeURIComponent(workspace)}/user/${encodeURIComponent(person)}` +
      `/time-entries?start=${since}&page-size=${PAGE}&page=${page}`;
    const answer = await ask(get, path, key);
    const parsed = v.safeParse(Entries, answer);
    if (!parsed.success) return note(db, account.id, problemOf(answer) ?? "failed");
    entries.push(...parsed.output);
    whole = parsed.output.length < PAGE;
  }
  // With more entries than four pages, the oldest days would get the hours of a part of theirs.
  if (!whole) return note(db, account.id, "many");

  const minutes = minutesByDay(entries, zone);
  const { results } = await db
    .prepare(HOURS_NOW)
    .bind(account.id, HOURS, first, today, JSON.stringify(links.map((l) => l.page)))
    .all<{ page: string; row: string; value: string }>();
  const now = new Map(results.map((c) => [`${c.page}\u001f${c.row}`, c.value]));
  const cells: Cell[] = [];
  for (const { page, clockify, starts } of links) {
    // Nothing before the first day of a project that starts later.
    for (let day = starts > first ? starts : first; day <= today; day = after(day, 1)) {
      const worked = minutes.get(clockify)?.get(day) ?? 0;
      const was = now.get(`${page}\u001f${day}`) ?? "";
      // A day with nothing in Clockify loses only hours Clockify wrote: typed ones stay.
      if (!worked && !CLOCK.test(was)) continue;
      const value = worked ? clock(worked) : "";
      if (was !== value) cells.push({ page, row: day, col: HOURS, value, at: time });
    }
  }
  if (cells.length) {
    // The account's own limits hold here too: then the hours wait for the next reading.
    const fits = !noRoom(account) && (await takeVersions(db, account.id, cells, time));
    if (!fits) return note(db, account.id, "full");
    await save(db, account.id, cells);
  }
  await note(db, account.id, "");
}

async function note(db: D1Database, user: number, problem: Problem | "") {
  await db.prepare(`UPDATE clockify SET problem = ?2 WHERE user = ?1`).bind(user, problem).run();
}
