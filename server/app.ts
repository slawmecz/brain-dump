import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { APIError } from "@anthropic-ai/sdk";
import * as v from "valibot";
import { checkLayout } from "../src/core/layout";
import { claudeClient, runAssistant, type Claude } from "./assistant";
import { Budget, monthBudget } from "./budget";
import type { GoogleProfile } from "./google";
import { changes, historyAfter, version, versions } from "./history";
import { layoutsBefore, layoutVersion, saveLayout } from "./layouts";
import { sync, type Account } from "./sync";
import { newToken, sha256 } from "./tokens";

export interface Bindings {
  DB: D1Database;
  GOOGLE_CLIENT_ID: string;
  /** Accounts that may use the assistant, comma separated. */
  AI_EMAILS?: string;
  ANTHROPIC_API_KEY?: string;
  /** Assistant requests per account per day, 40 when not set. */
  AI_DAILY_LIMIT?: string;
  /**
   * Dollars all accounts together may spend on the assistant per month (UTC), with exceptions
   * for single months: "5, 2027-01: 20". Not set: the assistant stays off.
   */
  AI_BUDGET?: string;
}

export interface Deps {
  verifyGoogle: (token: string, clientId: string) => Promise<GoogleProfile>;
  claude?: (apiKey: string) => Claude;
  now?: () => number;
}

type AppEnv = { Bindings: Bindings; Variables: { account: Account } };

const DAY = 86_400_000;
const SESSION_DAYS = 365;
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
  /** Sent again after a restore: `at` is this server's own time, not the device's. */
  resent: v.optional(v.literal(true)),
});

/**
 * Why a cell can't be saved, or null. Cells are checked one by one, so one bad cell (a pasted
 * book, say) never holds back the others; the device keeps it and says so.
 */
function problem({ page, row, col, value, at }: v.InferOutput<typeof Cell>): string | null {
  if (value.length > 100_000) return "too long";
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
});

const RestoreLayout = v.object({
  base: v.pipe(v.number(), v.integer(), v.minValue(1)),
  version: v.pipe(v.number(), v.integer(), v.minValue(1)),
});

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

const ACCOUNT = `SELECT id, email, name, seq, layout FROM users`;

export function createApp(deps: Deps) {
  const now = deps.now ?? Date.now;
  const app = new Hono<AppEnv>().basePath("/api");

  app.use(async (c, next) => {
    await next();
    c.res.headers.set("Cache-Control", "no-store");
    c.res.headers.set("X-Robots-Tag", "noindex");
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
      `SELECT u.id, u.email, u.name, u.seq, u.layout, s.expires
       FROM sessions AS s JOIN users AS u ON u.id = s.user
       WHERE s.hash = ? AND s.expires > ?`,
    )
      .bind(hash, time)
      .first<Account & { expires: number }>();
    if (!row) return null;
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

  const signedIn = createMiddleware<AppEnv>(async (c, next) => {
    const account = await signedInAccount(c);
    if (!account) return c.json({ error: "signed out" }, 401);
    c.set("account", account);
    await next();
  });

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
    if (!account && body.invite) {
      // Using up the invite is one statement, so a link can't make two accounts.
      const invite = await db
        .prepare(
          `UPDATE invites SET used = ?1
           WHERE hash = ?2 AND used IS NULL AND created > ?3 AND (email IS NULL OR email = ?4)
           RETURNING hash`,
        )
        .bind(time, await sha256(body.invite), time - INVITE_DAYS * DAY, email)
        .first<{ hash: string }>();
      if (invite) {
        await db.batch([
          db
            .prepare(
              `INSERT INTO users (email, name, created) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
            )
            .bind(email, profile.name, time),
          db
            .prepare(
              `UPDATE invites SET used_by = (SELECT id FROM users WHERE email = ?) WHERE hash = ?`,
            )
            .bind(email, invite.hash),
        ]);
        account = await find();
      }
    }
    if (!account) return c.json({ error: "invite" }, 403);

    const token = newToken();
    await db.batch([
      db.prepare(`DELETE FROM sessions WHERE user = ? AND expires < ?`).bind(account.id, time),
      db
        .prepare(`INSERT INTO sessions (hash, user, expires) VALUES (?, ?, ?)`)
        .bind(await sha256(token), account.id, time + SESSION_DAYS * DAY),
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

  app.post("/sync", signedIn, async (c) => {
    const body = await read(c, Sync);
    if (!body) return c.json({ error: "bad request" }, 400);
    if ((body.app ?? 0) < OLDEST_APP) return c.json({ error: "update" }, 426);
    const account = c.get("account");
    // The device still holds notes of another account: they must not end up in this one.
    if (body.user !== account.id) return c.json({ error: "other account" }, 409);
    // Correct for a device clock that is off, using the time the device says it sent this.
    const time = now();
    const skew = body.now === undefined ? 0 : time - body.now;
    const cells = [];
    const refused = [];
    for (const { resent, ...cell } of body.cells) {
      const reason = problem(cell);
      if (reason)
        refused.push({ page: cell.page, row: cell.row, col: cell.col, at: cell.at, reason });
      else cells.push({ ...cell, at: Math.max(0, Math.min(cell.at + (resent ? 0 : skew), time)) });
    }
    const reply = await sync(c.env.DB, account, cells, body.cursor, body.layoutVersion);
    return c.json(refused.length ? { ...reply, refused } : reply);
  });

  app.post("/layout", signedIn, async (c) => {
    const body = await read(c, SaveLayout);
    if (!body) return c.json({ error: "bad request" }, 400);
    const checked = checkLayout(body.layout);
    if (!checked.ok) return c.json({ errors: checked.errors }, 400);
    const account = c.get("account");
    if (body.base !== account.layout) return c.json({ version: account.layout }, 409);
    const version = await saveLayout(c.env.DB, account.id, body.base, checked.layout, now());
    // null: another device saved this version first.
    if (version === null) return c.json({ version: account.layout }, 409);
    return c.json({ version });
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
    const version = await saveLayout(c.env.DB, account.id, body.base, checked.layout, now());
    if (version === null) return c.json({ version: account.layout }, 409);
    return c.json({ version });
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
    const counted = await db
      .prepare(
        `INSERT INTO ai_usage (user, day, requests) VALUES (?1, ?2, 1)
         ON CONFLICT (user, day) DO UPDATE SET requests = requests + 1 WHERE requests < ?3
         RETURNING requests`,
      )
      .bind(account.id, day, Number(c.env.AI_DAILY_LIMIT) || 40)
      .first();
    if (!counted) return c.json({ error: "limit" }, 429);

    const month = day.slice(0, 7);
    const budget = new Budget(db, month, monthBudget(c.env.AI_BUDGET, month));
    const spent = { input: 0, output: 0, cost: 0 };
    try {
      const answer = await runAssistant({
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
      if (answer.budget && !answer.changed && !answer.notes) {
        return c.json({ error: "budget" }, 429);
      }
      return c.json(answer);
    } catch (e) {
      if (!(e instanceof APIError)) throw e;
      console.error("Claude API error", e.status, e.requestID);
      return c.json({ error: "claude" }, 502);
    } finally {
      await db
        .prepare(
          `UPDATE ai_usage SET input = input + ?, output = output + ?, cost = cost + ?
           WHERE user = ? AND day = ?`,
        )
        .bind(spent.input, spent.output, spent.cost, account.id, day)
        .run();
    }
  });

  app.notFound((c) => c.json({ error: "not found" }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "server" }, 500);
  });

  return app;
}
