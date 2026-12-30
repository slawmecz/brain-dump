import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { APIError } from "@anthropic-ai/sdk";
import * as v from "valibot";
import { appFor, checkLayout, hasDesk } from "../src/core/layout";
import { sameLayout } from "../src/core/place";
import { NOTE_LIMIT, wellFormed } from "../src/core/sheet";
import { giveVersions, noRoom, takeLayout, takeVersions } from "./allowance";
import { claudeClient, runAssistant, type Claude } from "./assistant";
import { Budget, dailyLimit, monthBudget } from "./budget";
import {
  clockifyGet,
  connect,
  connection,
  disconnect,
  projects,
  readHours,
  seal,
} from "./clockify";
import type { ClockifyGet } from "./clockify";
import type { GoogleProfile } from "./google";
import { changes, historyAfter, version, versions } from "./history";
import {
  hiddenNotes,
  holdsNotes,
  keepBoth,
  layoutsBefore,
  layoutVersion,
  saveLayout,
} from "./layouts";
import { listLinks, makeLink, openLink, switchOff } from "./share";
import { sync, type Account } from "./sync";
import { newToken, sha256 } from "./tokens";

export interface Bindings {
  DB: D1Database;
  GOOGLE_CLIENT_ID: string;
  /** Accounts that may use the assistant, comma separated. */
  AI_EMAILS?: string;
  ANTHROPIC_API_KEY?: string;
  /** Assistant requests per account per day, 40 when not set; 0 turns the assistant off. */
  AI_DAILY_LIMIT?: string;
  /**
   * Dollars all accounts together may spend on the assistant per month (UTC), with exceptions
   * for single months: "5, 2027-01: 20". Not set: the assistant stays off.
   */
  AI_BUDGET?: string;
  /** Seals the Clockify keys in the database: 32 random bytes in base64. */
  CLOCKIFY_SECRET?: string;
}

export interface Deps {
  verifyGoogle: (token: string, clientId: string) => Promise<GoogleProfile>;
  claude?: (apiKey: string) => Claude;
  clockify?: ClockifyGet;
  now?: () => number;
}

type AppEnv = { Bindings: Bindings; Variables: { account: Account; session: number } };

const DAY = 86_400_000;
const SESSION_DAYS = 365;
/** Devices signed in to one account at a time: far more than anyone has. */
const MOST_SESSIONS = 20;
const INVITE_DAYS = 14;

const Login = v.object({
  credential: v.pipe(v.string(), v.maxLength(8000)),
  invite: v.optional(v.pipe(v.string(), v.maxLength(100))),
});

/** The oldest app this server can sync with; an older one is asked to restart and update. */
const OLDEST_APP = 1;

const Cell = v.object({
  page: v.string(),
  row: v.string(),
  col: v.string(),
  value: v.string(),
  at: v.number(),
  /** When its last key was pressed, by the device's clock: before `at` if that was moved. */
  typed: v.optional(v.number()),
  /** Sent again after a restore: `at` is this server's own time, not the device's. */
  resent: v.optional(v.literal(true)),
});

/**
 * When a cell was typed, by this server's clock. A device whose clock is behind stamps an edit a
 * millisecond after the value it replaces, which is the server's time already; but it may have
 * been typed much later than that, so the time of its last key is corrected instead. A stamp at
 * most a second past the last key is mostly a cell changed twice in one millisecond, the
 * device's own time: on a clock that is ahead, that is corrected as before.
 */
function typedAt({ at, typed }: { at: number; typed?: number }, skew: number): number {
  if (typed === undefined || typed >= at) return at + skew;
  const key = Math.max(at, typed + skew);
  return at - typed <= 1000 ? Math.min(at + skew, key) : key;
}

/**
 * Why a cell can't be saved, or null. Cells are checked one by one, so one bad cell (a pasted
 * book, say) never holds back the others; the device keeps it and says so.
 */
function problem({ page, row, col, value, at }: v.InferOutput<typeof Cell>): string | null {
  if (value.length > NOTE_LIMIT) return "too long";
  const fits =
    page.length >= 1 &&
    page.length <= 40 &&
    row.length <= 80 &&
    col.length >= 1 &&
    col.length <= 80 &&
    Number.isInteger(at) &&
    at >= 0;
  return fits ? null : "bad cell";
}

const Sync = v.object({
  app: v.optional(v.number()),
  user: v.number(),
  cursor: v.pipe(v.number(), v.integer(), v.minValue(0)),
  layoutVersion: v.pipe(v.number(), v.integer(), v.minValue(0)),
  now: v.optional(v.pipe(v.number(), v.integer())),
  cells: v.pipe(v.array(Cell), v.maxLength(2000)),
});

const SaveLayout = v.object({
  base: v.pipe(v.number(), v.integer(), v.minValue(0)),
  layout: v.unknown(),
  /** Chosen on the first screen, which replaces the whole notebook. */
  fresh: v.optional(v.boolean()),
});

const RestoreLayout = v.object({
  base: v.pipe(v.number(), v.integer(), v.minValue(1)),
  version: v.pipe(v.number(), v.integer(), v.minValue(1)),
});

const ResendLayout = v.object({
  version: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1_000_000_000)),
  layout: v.unknown(),
});

const MakeLink = v.object({
  page: v.pipe(v.string(), v.maxLength(40)),
  label: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(60)),
});

const LinkOff = v.object({ id: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)) });

// Printable characters only: the key goes to Clockify in a header.
const ClockifyKey = v.object({ key: v.pipe(v.string(), v.trim(), v.regex(/^[!-~]{8,200}$/)) });

const Ask = v.object({
  chat: v.pipe(
    v.array(
      v.object({
        role: v.picklist(["user", "assistant"]),
        text: v.pipe(v.string(), v.minLength(1), v.maxLength(4000)),
      }),
    ),
    v.minLength(1),
    v.maxLength(40),
  ),
  /** The device's date, so "today" means the owner's day and not the server's. */
  today: v.optional(v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/))),
});

/** The owner's date: the device's when it is a day or less from the server's (time zones). */
function ownersDay(today: string | undefined, now: number): string {
  const server = new Date(now).toISOString().slice(0, 10);
  const days = today ? Math.abs(Date.parse(today) - Date.parse(server)) / 86_400_000 : NaN;
  return days <= 1 ? today! : server;
}

async function read<S extends v.GenericSchema>(c: Context, schema: S) {
  const parsed = v.safeParse(schema, await c.req.json().catch(() => null));
  return parsed.success ? parsed.output : null;
}

/** Lets `work` run to its end on the platform even when the browser goes away first. */
function keepGoing(c: Context, work: Promise<unknown>) {
  try {
    c.executionCtx.waitUntil(work.catch(() => undefined));
  } catch {
    // Called without the platform's context, as in the tests: the request waits for it anyway.
  }
}

/** A whole number from the address, `missing` when it isn't there, null when it isn't one. */
function whole(text: string | undefined, missing: number): number | null {
  if (text === undefined) return missing;
  return /^\d{1,15}$/.test(text) ? Number(text) : null;
}

function setSession(c: Context, token: string) {
  setCookie(c, "session", token, {
    prefix: "host",
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "Lax",
    maxAge: SESSION_DAYS * 86_400,
  });
}

function publicUser(env: Bindings, account: Account) {
  const allowed = (env.AI_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase());
  return {
    id: account.id,
    email: account.email,
    name: account.name,
    ai: allowed.includes(account.email),
  };
}

const ACCOUNT = `SELECT id, email, name, seq, layout, google FROM users`;

export function createApp(deps: Deps) {
  const now = deps.now ?? Date.now;
  const clockify = deps.clockify ?? clockifyGet;
  const app = new Hono<AppEnv>().basePath("/api");

  app.use(async (c, next) => {
    await next();
    c.res.headers.set("Cache-Control", "no-store");
    c.res.headers.set("X-Robots-Tag", "noindex");
    c.res.headers.set("X-Content-Type-Options", "nosniff");
    c.res.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    c.res.headers.set("Referrer-Policy", "no-referrer");
  });

  // Anything that changes data must come from the app's own pages, as JSON. A form on another
  // site can't send JSON, and a script there would need a CORS permission this API never gives.
  app.use(async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      if (c.req.header("origin") !== new URL(c.req.url).origin) {
        return c.json({ error: "origin" }, 403);
      }
      if (!c.req.header("content-type")?.startsWith("application/json")) {
        return c.json({ error: "json only" }, 415);
      }
    }
    await next();
  });

  app.use(bodyLimit({ maxSize: 1 << 20, onError: (c) => c.json({ error: "too large" }, 413) }));

  async function signedInAccount(c: Context<AppEnv>): Promise<Account | null> {
    const token = getCookie(c, "session", "host");
    if (!token) return null;
    const hash = await sha256(token);
    const time = now();
    const row = await c.env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.seq, u.layout, u.stored, u.room, s.expires
       FROM sessions AS s JOIN users AS u ON u.id = s.user
       WHERE s.hash = ? AND s.expires > ?`,
    )
      .bind(hash, time)
      .first<Account & { expires: number }>();
    if (!row) return null;
    // The browser as a number, for telling whose text a cell holds (see SAVE in sync.ts). From
    // the hash, not the row's number: that of a row deleted on sign-out is given out again.
    c.set("session", parseInt(hash.slice(0, 11), 16));
    // A session in use stays valid for another year. Renewed about once a month, not on every
    // request, to save database writes.
    if (row.expires < time + (SESSION_DAYS - 30) * DAY) {
      await c.env.DB.prepare(`UPDATE sessions SET expires = ? WHERE hash = ?`)
        .bind(time + SESSION_DAYS * DAY, hash)
        .run();
      setSession(c, token);
    }
    const { expires: _, ...account } = row;
    return account;
  }

  /** The answer when the account may not save another layout now, or null. */
  async function overLimit(c: Context<AppEnv>, account: Account) {
    if (noRoom(account)) return c.json({ error: "full" }, 507);
    if (!(await takeLayout(c.env.DB, account.id, now()))) {
      return c.json({ error: "allowance" }, 429);
    }
    return null;
  }

  // A tab still showing another account, after this one signed in on the same browser: for
  // that account the browser is signed out. An app from before the tabs named their account
  // can't be told from such a tab, so it is asked to update; only its sync goes on, as the
  // notes it sends name their account (checked there).
  function signedInAs(mustName: boolean) {
    return createMiddleware<AppEnv>(async (c, next) => {
      const account = await signedInAccount(c);
      if (!account) return c.json({ error: "signed out" }, 401);
      const shown = c.req.header("x-account");
      if (shown === undefined && mustName) return c.json({ error: "update" }, 426);
      if (shown !== undefined && shown !== String(account.id)) {
        return c.json({ error: "other account" }, 401);
      }
      c.set("account", account);
      await next();
    });
  }
  const signedIn = signedInAs(true);

  app.get("/me", async (c) => {
    const account = await signedInAccount(c);
    if (!account) return c.json({ clientId: c.env.GOOGLE_CLIENT_ID }, 401);
    return c.json({ user: publicUser(c.env, account) });
  });

  app.post("/login", async (c) => {
    const body = await read(c, Login);
    if (!body) return c.json({ error: "bad request" }, 400);
    let profile: GoogleProfile;
    try {
      profile = await deps.verifyGoogle(body.credential, c.env.GOOGLE_CLIENT_ID);
    } catch {
      return c.json({ error: "google" }, 401);
    }
    const db = c.env.DB;
    const email = profile.email.toLowerCase();
    const time = now();
    const find = () => db.prepare(`${ACCOUNT} WHERE email = ?`).bind(email).first<Account>();

    let account = await find();
    if (body.invite) {
      // The first account that opens a link uses it up, a known one too, so that it can't be
      // passed on. A new account is made in the same batch, so a failure leaves the link open.
      const hash = await sha256(body.invite);
      const use = db
        .prepare(
          `UPDATE invites SET used = ?1, used_by = ?5
           WHERE hash = ?2 AND used IS NULL AND created > ?3 AND (email IS NULL OR email = ?4)`,
        )
        .bind(time, hash, time - INVITE_DAYS * DAY, email, account?.id ?? null);
      if (account) await use.run();
      else {
        // used_by is still empty only on the invite this batch has just used.
        const fresh = `SELECT 1 FROM invites WHERE hash = ?4 AND used = ?3 AND used_by IS NULL`;
        await db.batch([
          use,
          db
            .prepare(
              `INSERT INTO users (email, name, created) SELECT ?1, ?2, ?3 WHERE EXISTS (${fresh})
               ON CONFLICT DO NOTHING`,
            )
            .bind(email, profile.name, time, hash),
          db
            .prepare(
              `UPDATE invites SET used_by = (SELECT id FROM users WHERE email = ?1)
               WHERE hash = ?2 AND used = ?3 AND used_by IS NULL`,
            )
            .bind(email, hash, time),
        ]);
        account = await find();
      }
    }
    if (!account) return c.json({ error: "invite" }, 403);
    // An address can pass to another Google account: the notes stay with the first one.
    if (account.google && account.google !== profile.sub) {
      return c.json({ error: "google account" }, 403);
    }

    const token = newToken();
    await db.batch([
      db
        .prepare(`UPDATE users SET google = ? WHERE id = ? AND google IS NULL`)
        .bind(profile.sub, account.id),
      db.prepare(`DELETE FROM sessions WHERE user = ? AND expires < ?`).bind(account.id, time),
      db
        .prepare(`INSERT INTO sessions (hash, user, expires) VALUES (?, ?, ?)`)
        .bind(await sha256(token), account.id, time + SESSION_DAYS * DAY),
      // The devices signed in longest ago without use go first.
      db
        .prepare(
          `DELETE FROM sessions WHERE user = ?1 AND hash NOT IN
             (SELECT hash FROM sessions WHERE user = ?1 ORDER BY expires DESC LIMIT ?2)`,
        )
        .bind(account.id, MOST_SESSIONS),
    ]);
    setSession(c, token);
    return c.json({ user: publicUser(c.env, account) });
  });

  app.post("/logout", async (c) => {
    const token = getCookie(c, "session", "host");
    if (token) {
      await c.env.DB.prepare(`DELETE FROM sessions WHERE hash = ?`)
        .bind(await sha256(token))
        .run();
    }
    deleteCookie(c, "session", { prefix: "host", path: "/", secure: true });
    return c.body(null, 204);
  });

  app.post("/sync", signedInAs(false), async (c) => {
    const body = await read(c, Sync);
    if (!body) return c.json({ error: "bad request" }, 400);
    const client = body.app ?? 0;
    if (client < OLDEST_APP) return c.json({ error: "update" }, 426);
    const account = c.get("account");
    // The device still holds notes of another account: they must not end up in this one.
    if (body.user !== account.id) return c.json({ error: "other account" }, 409);
    // An app too old for the account's layout (the first can't draw projects) updates first.
    if (body.layoutVersion !== account.layout) {
      const layout = await layoutVersion(c.env.DB, account.id, account.layout);
      if (layout && appFor(layout) > client) return c.json({ error: "update" }, 426);
    }
    // Correct for a device clock that is off, using the time the device says it sent this.
    const time = now();
    const skew = body.now === undefined ? 0 : time - body.now;
    const cells: v.InferOutput<typeof Cell>[] = [];
    const refused = [];
    for (const { resent, typed, ...cell } of body.cells) {
      const reason = problem(cell);
      if (reason)
        refused.push({ page: cell.page, row: cell.row, col: cell.col, at: cell.at, reason });
      else {
        const at = Math.max(
          0,
          Math.min(resent ? cell.at : typedAt({ ...cell, typed }, skew), time),
        );
        cells.push({
          ...cell,
          value: wellFormed(cell.value),
          at,
          // By the device's own clock, which puts the texts of one browser in order (see SAVE).
          // A value sent again has the server's time and none of the device's.
          typed: resent ? undefined : (typed ?? cell.at),
        });
      }
    }
    // Over the account's limits nothing is saved; the device keeps its edits and says why.
    if (cells.length) {
      if (noRoom(account)) return c.json({ error: "full" }, 507);
      if (!(await takeVersions(c.env.DB, account.id, cells, time))) {
        return c.json({ error: "allowance" }, 429);
      }
    }
    // Hours from Clockify, at most every five minutes, come in before the reply, which then
    // brings them along. Clockify failing or slow never fails a sync.
    await readHours(c.env.DB, account, clockify, time, c.env.CLOCKIFY_SECRET).catch((e) =>
      console.error(e),
    );
    const from = { session: c.get("session"), time };
    const reply = await sync(c.env.DB, account, cells, body.cursor, body.layoutVersion, from).catch(
      async (e: unknown) => {
        // Nothing was saved, so the day's allowance gets back what this took: the device sends
        // the same notes again, and they must not be refused for a save that failed.
        if (cells.length) {
          await giveVersions(c.env.DB, account.id, cells, time).catch((err) => console.error(err));
        }
        throw e;
      },
    );
    return c.json(refused.length ? { ...reply, refused } : reply);
  });

  app.post("/layout", signedIn, async (c) => {
    const body = await read(c, SaveLayout);
    if (!body) return c.json({ error: "bad request" }, 400);
    const checked = checkLayout(body.layout);
    if (!checked.ok) return c.json({ errors: checked.errors }, 400);
    const account = c.get("account");
    if (body.base !== account.layout) return c.json({ version: account.layout }, 409);
    // Tables or projects are chosen when a notebook is made, and again only while it is empty.
    const current = await layoutVersion(c.env.DB, account.id, account.layout);
    const kind = !!current && hasDesk(current) !== hasDesk(checked.layout);
    if ((kind || (current && body.fresh)) && (await holdsNotes(c.env.DB, account.id))) {
      // Started again on a device that looked empty only because it hadn't synced yet: it
      // syncs now and gets the notes.
      if (body.fresh) return c.json({ version: account.layout }, 409);
      return c.json({ errors: ["a notebook that holds notes keeps tables or projects"] }, 400);
    }
    const over = await overLimit(c, account);
    if (over) return over;
    const saved = await saveLayout(c.env.DB, account.id, body.base, checked.layout, now());
    // null: another device saved this version first.
    if (saved === null) return c.json({ version: account.layout }, 409);
    // The layout as saved, which can read numbers as before (see keepNumbers).
    return c.json(saved);
  });

  // Taking back a change of the layout never needs the assistant: an old version is saved
  // again as the newest one, so this can be taken back too.
  app.post("/layout/restore", signedIn, async (c) => {
    const body = await read(c, RestoreLayout);
    if (!body || body.version >= body.base) return c.json({ error: "bad request" }, 400);
    const account = c.get("account");
    if (body.base !== account.layout) return c.json({ version: account.layout }, 409);
    const old = await layoutVersion(c.env.DB, account.id, body.version);
    if (!old) return c.json({ error: "not found" }, 404);
    const checked = checkLayout(old);
    if (!checked.ok) return c.json({ errors: checked.errors }, 400);
    // As when a layout is saved: tables or projects change only while the notebook is empty.
    const current = await layoutVersion(c.env.DB, account.id, account.layout);
    const kind = !!current && hasDesk(current) !== hasDesk(checked.layout);
    if (kind && (await holdsNotes(c.env.DB, account.id))) {
      return c.json({ errors: ["a notebook that holds notes keeps tables or projects"] }, 400);
    }
    const over = await overLimit(c, account);
    if (over) return over;
    const saved = await saveLayout(c.env.DB, account.id, body.base, checked.layout, now());
    if (saved === null) return c.json({ version: account.layout }, 409);
    return c.json({ version: saved.version });
  });

  // After the database was put back, a device that holds a newer layout gives it back under its
  // own number, so devices that hold an older one take it, as they would have before.
  app.post("/layout/resend", signedIn, async (c) => {
    const body = await read(c, ResendLayout);
    if (!body) return c.json({ error: "bad request" }, 400);
    const account = c.get("account");
    const { id, layout: base } = account;
    // The account's number has reached the device's since the database was put back.
    const behind = body.version <= base;
    const checked = checkLayout(body.layout);
    if (!checked.ok) {
      return behind ? c.json({ version: base }, 409) : c.json({ errors: checked.errors }, 400);
    }
    const current = await layoutVersion(c.env.DB, id, base);
    if (behind) {
      // One the server keeps under that number, as the newest, or just before it (sent once
      // already, when the answer was lost) goes no further.
      const kept = await Promise.all(
        [body.version, base - 1].map((version) => layoutVersion(c.env.DB, id, version)),
      );
      const known = [...kept, current].some((l) => l && sameLayout(l, checked.layout));
      if (known || !current) return c.json({ version: base }, 409);
    }
    const over = await overLimit(c, account);
    if (over) return over;
    // Saved since the database was put back, such as a project added on another device: when
    // the layout sent would hide notes in it, or the account reached its number meanwhile, that
    // one stays the newest, and the one sent is kept before it, where History brings it back.
    if (current && (behind || (await hiddenNotes(c.env.DB, id, current, checked.layout)).length)) {
      const version = behind ? base + 1 : body.version;
      const newest = await keepBoth(c.env.DB, id, base, current, checked.layout, version, now());
      if (newest === null) return c.json({ version: base }, 409);
      return c.json({ version: newest });
    }
    const saved = await saveLayout(c.env.DB, id, base, checked.layout, now(), null, body.version);
    if (saved === null) return c.json({ version: account.layout }, 409);
    return c.json({ version: saved.version });
  });

  app.get("/layouts", signedIn, async (c) => {
    const before = whole(c.req.query("before"), Number.MAX_SAFE_INTEGER);
    if (before === null) return c.json({ error: "bad request" }, 400);
    return c.json(await layoutsBefore(c.env.DB, c.get("account").id, before, 10));
  });

  app.get("/changes", signedIn, async (c) => {
    const seq = whole(c.req.query("before"), Number.MAX_SAFE_INTEGER);
    const id = whole(c.req.query("id"), 0);
    if (seq === null || id === null) return c.json({ error: "bad request" }, 400);
    return c.json(await changes(c.env.DB, c.get("account").id, { seq, id }, 50));
  });

  app.get("/versions", signedIn, async (c) => {
    const { page, row, col } = c.req.query();
    if (page === undefined || row === undefined || col === undefined) {
      return c.json({ error: "bad request" }, 400);
    }
    const cell = { page, row, col };
    return c.json({ versions: await versions(c.env.DB, c.get("account").id, cell, 100) });
  });

  app.get("/version/:id", signedIn, async (c) => {
    const id = whole(c.req.param("id"), 0);
    if (!id) return c.json({ error: "bad request" }, 400);
    const found = await version(c.env.DB, c.get("account").id, id);
    return found ? c.json(found) : c.json({ error: "not found" }, 404);
  });

  app.get("/history", signedIn, async (c) => {
    const seq = whole(c.req.query("after"), 0);
    const id = whole(c.req.query("id"), 0);
    if (seq === null || id === null) return c.json({ error: "bad request" }, 400);
    return c.json(await historyAfter(c.env.DB, c.get("account").id, { seq, id }, 500));
  });

  app.post("/assistant", signedIn, async (c) => {
    const account = c.get("account");
    if (!publicUser(c.env, account).ai) return c.json({ error: "not allowed" }, 403);
    const key = c.env.ANTHROPIC_API_KEY;
    if (!key) return c.json({ error: "unavailable" }, 503);
    const body = await read(c, Ask);
    if (!body) return c.json({ error: "bad request" }, 400);
    const chat = body.chat.slice(-20);
    while (chat[0]?.role === "assistant") chat.shift();
    if (chat.at(-1)?.role !== "user") return c.json({ error: "bad request" }, 400);

    // Counted before the model is called, in one statement, so parallel requests can't go over.
    const db = c.env.DB;
    const day = new Date(now()).toISOString().slice(0, 10);
    const limit = dailyLimit(c.env.AI_DAILY_LIMIT);
    const counted =
      limit > 0 &&
      (await db
        .prepare(
          `INSERT INTO ai_usage (user, day, requests) VALUES (?1, ?2, 1)
           ON CONFLICT (user, day) DO UPDATE SET requests = requests + 1 WHERE requests < ?3
           RETURNING requests`,
        )
        .bind(account.id, day, limit)
        .first());
    if (!counted) return c.json({ error: "limit" }, 429);

    const month = day.slice(0, 7);
    const budget = new Budget(db, month, monthBudget(c.env.AI_BUDGET, month));
    const spent = { input: 0, output: 0, cost: 0 };
    const turn = (async () => {
      try {
        return await runAssistant({
          claude: (deps.claude ?? claudeClient)(key),
          db,
          user: account.id,
          version: account.layout,
          layout: await layoutVersion(db, account.id, account.layout),
          chat,
          today: ownersDay(body.today, now()),
          now,
          budget,
          spent,
        });
      } finally {
        await db
          .prepare(
            `UPDATE ai_usage SET input = input + ?, output = output + ?, cost = cost + ?
             WHERE user = ? AND day = ?`,
          )
          .bind(spent.input, spent.output, spent.cost, account.id, day)
          .run();
      }
    })();
    // A closed tab must not stop the turn half way: what a model call holds of the month's
    // budget is given back only when the call ends.
    keepGoing(c, turn);
    try {
      const answer = await turn;
      if (answer.budget && !answer.changed && !answer.notes) {
        return c.json({ error: "budget" }, 429);
      }
      return c.json(answer);
    } catch (e) {
      if (!(e instanceof APIError)) throw e;
      console.error("Claude API error", e.status, e.requestID);
      return c.json({ error: "claude" }, 502);
    }
  });

  // Read-only links to one project, for someone without an account (see share.ts).
  app.post("/share-links", signedIn, async (c) => {
    const body = await read(c, MakeLink);
    if (!body) return c.json({ error: "bad request" }, 400);
    const account = c.get("account");
    // A link made counts as a change of the layout, so links can't be made without end.
    if (!(await takeLayout(c.env.DB, account.id, now()))) {
      return c.json({ error: "allowance" }, 429);
    }
    const made = await makeLink(c.env.DB, account.id, body.page, body.label, now());
    if (made === "not a project") return c.json({ error: "not a project" }, 400);
    if (made === "too many") return c.json({ error: "too many" }, 429);
    return c.json(made);
  });

  app.get("/share-links", signedIn, async (c) =>
    c.json({ links: await listLinks(c.env.DB, c.get("account").id) }),
  );

  app.post("/share-links/off", signedIn, async (c) => {
    const body = await read(c, LinkOff);
    if (!body) return c.json({ error: "bad request" }, 400);
    const done = await switchOff(c.env.DB, c.get("account").id, body.id, now());
    return done ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
  });

  // Clockify: the key goes in once and never comes back out; the app sees the name only.
  app.get("/clockify", signedIn, async (c) => {
    const found = await connection(c.env.DB, c.get("account").id);
    return c.json(found ? { connected: true, ...found } : { connected: false });
  });

  app.post("/clockify", signedIn, async (c) => {
    const body = await read(c, ClockifyKey);
    if (!body) return c.json({ error: "refused" }, 400);
    // A key is kept sealed or not at all: without the secret none is taken.
    const sealed = await seal(body.key, c.env.CLOCKIFY_SECRET);
    if (!sealed) return c.json({ error: "unavailable" }, 503);
    const account = c.get("account");
    // Each key tried is a request to Clockify: counted as a change of the layout is.
    if (!(await takeLayout(c.env.DB, account.id, now()))) {
      return c.json({ error: "tries" }, 429);
    }
    const done = await connect(c.env.DB, account.id, body.key, sealed, clockify);
    return "name" in done ? c.json(done) : c.json({ error: done.problem }, 502);
  });

  app.post("/clockify/off", signedIn, async (c) => {
    await disconnect(c.env.DB, c.get("account").id);
    return c.json({ ok: true });
  });

  app.get("/clockify/projects", signedIn, async (c) => {
    const { DB, CLOCKIFY_SECRET } = c.env;
    const list = await projects(DB, c.get("account").id, clockify, now(), CLOCKIFY_SECRET);
    if (!list) return c.json({ error: "not connected" }, 404);
    return "problem" in list ? c.json({ error: list.problem }, 502) : c.json({ projects: list });
  });

  // The reader's page sends the key in a header, so it is in no address and in no log.
  app.get("/share", async (c) => {
    const shared = await openLink(c.env.DB, c.req.header("share-key") ?? "", now());
    if (shared === "not found") return c.json({ error: "not found" }, 404);
    if (shared === "busy") return c.json({ error: "busy" }, 429);
    return c.json(shared);
  });

  app.notFound((c) => c.json({ error: "not found" }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "server" }, 500);
  });

  return app;
}
