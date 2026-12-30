// Admin tasks for the hosted app. They go through Wrangler, so they need the Cloudflare login
// of the account that owns the database. The website itself has no admin pages.
//
//   npm run admin -- invite [email]          a link for one new account, valid two weeks
//   npm run admin -- accounts                who has an account, and how much each keeps
//   npm run admin -- room <email> <millions> lets the account keep more characters than the
//                                            100 million every account may keep
//   npm run admin -- export <email> <file.zip>
//       all notes of an account with their whole history, the same file the app saves
//   npm run admin -- move <email> <new>      the account signs in with another Google address;
//                                            signed out as below, and Clockify disconnected
//   npm run admin -- signout <email>         ends the account's sessions on all devices and
//                                            switches off its share links
//   npm run admin -- backup <folder> [email ...]
//       a new dated folder in <folder> with a copy of every account (the file the app saves)
//       and the whole database as SQL, all read back and checked; meant to run on a schedule.
//       With emails, only those accounts are copied, and the SQL file, which holds every
//       account, is only checked against and not kept.
//   npm run admin -- layout <email> <file>   the account's tables and columns as they are now
//   npm run admin -- setlayout <email> <file> <version>
//       saves the layout in <file> as the account's next version, but only while the account
//       is still at <version>, so nothing changed in the meantime is overwritten
//   npm run admin -- seed <email> <file>     adds starter rows (names of yearly items) that
//       the account doesn't have yet; nothing typed is ever overwritten
//   npm run admin -- import <copy.zip or notes.json> <email> [--yes]
//       sends the notes of a copy (from the app, export or backup) into an account, as a
//       device would: nothing newer is overwritten, nothing is deleted, and sending a copy
//       twice adds nothing. Without --yes it only says what it would send.
//   npm run admin -- epoch --yes
//       after the database was put back to an earlier state (Time Travel or a backup's
//       database.sql): every device sends all its notes again, so nothing typed since is lost;
//       everyone signs in again, every share link and open invite is switched off, and Clockify
//       keys are removed. Run it at once, before the app is used again: a device notices a
//       put-back by itself only while the database is behind it
//   npm run admin -- budget [release --yes]
//       what the assistant spent this month (UTC), all accounts together and each one, and
//       what calls hold that have not ended. A call cut off by the platform holds its share
//       until the month ends; after comparing with the usage page of the Claude Console,
//       "release --yes" gives it back
//
// setlayout, seed and import save through the app's API at SITE with a session that lasts a
// quarter of an hour, so the same checks and rules apply as to any device.
// Add --local to use the local database of `npm run api` instead (and SITE=http://localhost:8788).

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { dayKey } from "../src/core/dates.ts";
import { checkLayout, hiddenParts, inPart, type Layout, type Part } from "../src/core/layout.ts";
import { checkStarter, starterCells, type StarterRows } from "../src/core/starters.ts";
import * as v from "valibot";
import { buildExport, type ExportCell, type ExportData } from "../src/export/build.ts";
import { unzip } from "../src/export/zip.ts";
import {
  compare,
  folderName,
  fromSql,
  inSteps,
  newestFirst,
  wentDown,
  type Cell,
  type Difference,
  type Stored,
  type Summary,
} from "./backup.ts";
import { AFTER_PUT_BACK } from "./epoch.ts";
import { moveAccount, signOutAccount } from "./move.ts";

const SITE = process.env.SITE ?? "https://notes.slawek.page";
const DATABASE = "brain-dump";
const WRANGLER = fileURLToPath(
  new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url),
);

const args = process.argv.slice(2);
const where = args.includes("--local") ? "--local" : "--remote";
const sure = args.includes("--yes");
const [command, ...params] = args.filter((a) => a !== "--local" && a !== "--yes");

function wrangler(...words: string[]): string {
  return execFileSync(process.execPath, [WRANGLER, ...words, where], {
    encoding: "utf8",
    maxBuffer: 1 << 30,
    stdio: ["inherit", "pipe", "inherit"],
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
  });
}

type Row = Record<string, string | number | null>;

function sql(query: string): { results: Row[] } {
  // Windows cuts a command line at 32 767 characters.
  if (query.length > 30_000) throw new Error("Query too long for one command.");
  const out = wrangler("d1", "execute", DATABASE, "--json", "--command", query);
  return JSON.parse(out)[0];
}

// Texts are read as hex, so they arrive byte for byte whatever wrangler's output does on the
// way. A copy is then exact, and where the SQL file differs from it, the SQL file is wrong.
const hexed = (...columns: string[]) => columns.map((c) => `hex(${c}) AS ${c}`).join(", ");
const fromHex = (hex: Row[string]) => Buffer.from(String(hex), "hex").toString("utf8");

const cellOf = (c: Row): Cell => ({
  page: fromHex(c.page),
  row: fromHex(c.row),
  col: fromHex(c.col),
  value: fromHex(c.value),
  at: Number(c.at),
  seq: Number(c.seq),
});

/** Everything an account holds, read a step at a time. */
function readNotes(id: number): Stored {
  const [user] = sql(`SELECT seq, layout FROM users WHERE id = ${id}`).results;
  const layouts = inSteps<Row>(
    (step, last) =>
      sql(
        `SELECT version, at, ${hexed("body")} FROM layouts
         WHERE user = ${id} AND version > ${last?.version ?? 0} ORDER BY version LIMIT ${step}`,
      ).results,
  ).map((l) => ({ version: Number(l.version), at: Number(l.at), body: fromHex(l.body) }));
  // By change number, as devices sync: a row changed in the meantime comes again later, so
  // none is missed, and the last one read is the newest.
  const cells = inSteps<Row>(
    (step, last) =>
      sql(
        `SELECT ${hexed("page", "row", "col", "value")}, at, seq FROM cells
         WHERE user = ${id} AND seq > ${last?.seq ?? -1} ORDER BY seq LIMIT ${step}`,
      ).results,
  ).map(cellOf);
  const history = inSteps<Row>((step, last) => {
    const seq = last?.seq ?? -1;
    return sql(
      `SELECT id, ${hexed("page", "row", "col", "value")}, at, seq FROM history
       WHERE user = ${id} AND seq >= ${seq} AND (seq > ${seq} OR id > ${last?.id ?? 0})
       ORDER BY seq, id LIMIT ${step}`,
    ).results;
  }).map((h) => ({ id: Number(h.id), ...cellOf(h) }));
  return {
    seq: Number(user.seq),
    layout: Number(user.layout),
    layouts,
    cells: [...new Map(cells.map((c) => [JSON.stringify([c.page, c.row, c.col]), c])).values()],
    history: [...new Map(history.map((h) => [h.id, h])).values()],
  };
}

const plain = ({ page, row, col, value, at }: Cell): ExportCell => ({ page, row, col, value, at });

/** The data of the file the app saves, from what the database holds. */
function exportData(user: Row, notes: Stored): ExportData {
  const current = notes.layouts.find((l) => l.version === notes.layout);
  return {
    exportedAt: Date.now(),
    account: { id: Number(user.id), email: String(user.email), name: String(user.name) },
    layout: current ? (JSON.parse(current.body) as Layout) : null,
    layoutVersion: notes.layout,
    layouts: notes.layouts.map((l) => ({
      version: l.version,
      at: l.at,
      layout: JSON.parse(l.body) as unknown,
    })),
    cells: notes.cells.map(plain),
    history: notes.history.map(plain),
    historyComplete: true,
    log: [],
  };
}

function quote(text: string): string {
  return `'${text.replaceAll("'", "''")}'`;
}

function email(value: string | undefined): string {
  if (!value || !/^[^\s'"@]+@[^\s'"@]+\.[^\s'"@]+$/.test(value)) {
    throw new Error(`Not an email address: ${value ?? "(missing)"}`);
  }
  return `'${value.toLowerCase()}'`;
}

function account(address: string | undefined): Row {
  const found = sql(`SELECT id, email, name, created FROM users WHERE email = ${email(address)}`);
  if (!found.results.length) throw new Error(`No account for ${address}`);
  return found.results[0];
}

function file(path: string | undefined): string {
  if (!path) throw new Error("Give the file.");
  return path;
}

function currentLayout(user: Row): { version: number; layout: Layout | null } {
  const [row] = sql(
    `SELECT u.layout AS version, l.body FROM users AS u
     LEFT JOIN layouts AS l ON l.user = u.id AND l.version = u.layout
     WHERE u.id = ${user.id}`,
  ).results;
  return {
    version: Number(row.version),
    layout: row.body ? (JSON.parse(String(row.body)) as Layout) : null,
  };
}

/** How many filled cells a part of a page holds. */
function notesIn(user: Row, part: Part): number {
  const rows = sql(
    `SELECT substr(row, 1, instr(row, '/')) AS section, col, count(*) AS n FROM cells
     WHERE user = ${user.id} AND page = ${quote(part.page)} AND value <> ''
     GROUP BY section, col`,
  ).results;
  return rows
    .filter((r) => inPart(part, String(r.section), String(r.col)))
    .reduce((sum, r) => sum + Number(r.n), 0);
}

/** A part as the setlayout command prints it: "page", "page/column" or "page, section s". */
const partName = (part: Part) =>
  part.column
    ? `${part.page}/${part.column}`
    : part.section
      ? `${part.page}, section ${part.section}`
      : part.page;

const MB = 1_000_000;
const mb = (bytes: number) => `${(bytes / MB).toFixed(1)} MB`;
const millions = (chars: number) => (chars / 1_000_000).toFixed(1);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** What is wrong with a copy as it is on the disk, or null when it holds exactly the data. */
function copyProblem(bytes: Uint8Array, data: ExportData): string | null {
  try {
    const json = unzip(bytes).get("notes.json");
    if (!json) return "it has no notes.json";
    const notes = JSON.parse(new TextDecoder().decode(json)) as Record<string, unknown>;
    const parts = (["layout", "layouts", "cells", "history"] as const).filter(
      (part) => !isDeepStrictEqual(notes[part], data[part]),
    );
    return parts.length ? `its ${parts.join(", ")} differ from what was read` : null;
  } catch (e) {
    return (e instanceof Error ? e.message : String(e)).replace(/\.$/, "");
  }
}

/** The size of the hosted database, as Cloudflare reports it. */
function databaseBytes(): number | null {
  if (where !== "--remote") return null;
  const out = execFileSync(process.execPath, [WRANGLER, "d1", "info", DATABASE, "--json"], {
    encoding: "utf8",
    stdio: ["inherit", "pipe", "inherit"],
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
  });
  return Number(JSON.parse(out).database_size) || null;
}

/** The summary of the newest earlier copy that has one. */
function lastSummary(
  root: string,
  names: string[],
  warnings: string[],
): { folder: string; summary: Summary } | null {
  for (const folder of newestFirst(names)) {
    const file = path.join(root, folder, "summary.json");
    if (!existsSync(file)) continue; // a copy that was not finished
    try {
      return { folder, summary: JSON.parse(readFileSync(file, "utf8")) as Summary };
    } catch {
      warnings.push(`${file} can't be read`);
    }
  }
  return null;
}

const listed = (found: Difference[]) =>
  found
    .slice(0, 5)
    .map((d) => `${d.table} ${d.row}${d.problem === "text" ? "" : ` ${d.problem}`}`)
    .concat(found.length > 5 ? [`${found.length - 5} more`] : [])
    .join("; ");

/** Loads the SQL file and compares it with the copies, which were made before it. */
function checkSql(
  dump: Buffer,
  copies: Map<number, Stored>,
  warnings: string[],
  problems: string[],
) {
  try {
    const db = new DatabaseSync(":memory:");
    db.exec(dump.toString("utf8"));
    for (const [id, copy] of copies) {
      const other = fromSql(db, id);
      if (!other) {
        problems.push(`account ${id} is not in database.sql`);
        continue;
      }
      const found = compare(copy, other);
      const texts = found.filter((d) => d.problem === "text");
      const others = found.filter((d) => d.problem !== "text");
      if (texts.length) {
        warnings.push(
          `database.sql would bring back ${texts.length} text(s) of account ${id} changed ` +
            `(${listed(texts)}); its ZIP copy has them exactly`,
        );
      }
      if (others.length) {
        problems.push(`account ${id}: database.sql and its copy differ (${listed(others)})`);
      }
    }
    db.close();
  } catch (e) {
    problems.push(`database.sql can't be read back: ${e instanceof Error ? e.message : e}`);
  }
  const long = dump
    .toString("utf8")
    .split("\n")
    .filter((line) => Buffer.byteLength(line) > 100_000).length;
  if (long) {
    warnings.push(
      `database.sql has ${long} line(s) over 100 KB, more than D1 loads in one statement; ` +
        `those notes come back from the ZIP copies`,
    );
  }
}

/**
 * A new dated folder with a copy of every account (the file the app saves) and the whole
 * database as SQL. Each copy is read back from the disk, the SQL file must hold the same notes,
 * and nothing may have gone down since the copy before. With `asked`, only those accounts are
 * copied, and the SQL file, which holds every account, is checked against and not kept.
 */
/** What signing an account out ends, counted before it is done. */
function openDoors(user: unknown) {
  const [{ n }] = sql(`SELECT count(*) AS n FROM sessions WHERE user = ${user}`).results;
  const [{ links }] = sql(
    `SELECT count(*) AS links FROM share_links WHERE user = ${user} AND revoked IS NULL`,
  ).results;
  const [clockify] = sql(`SELECT name FROM clockify WHERE user = ${user}`).results;
  const ended =
    `${n} session(s) ended and ${links} share link(s) switched off ` +
    `(make new links for whoever should still read).`;
  return { ended, clockify: clockify ? String(clockify.name) : "" };
}

function backup(root: string, asked: string[]): void {
  for (const address of asked) email(address); // stops at a mistyped address
  const only = asked.map((address) => address.toLowerCase());
  const now = new Date();
  mkdirSync(root, { recursive: true });
  const names = readdirSync(root);
  const day = dayKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const folder = path.join(root, folderName(names, day));
  mkdirSync(folder); // never into one that exists, so no copy is written over
  try {
    const warnings: string[] = [];
    const problems: string[] = [];
    const [meta] = sql(`SELECT value FROM meta WHERE key = 'epoch'`).results;
    const copies = new Map<number, Stored>();
    const accounts: Summary["accounts"] = [];
    const which = only.length ? `WHERE email IN (${only.map(email).join(", ")})` : "";
    const users = sql(`SELECT id, email, name FROM users ${which} ORDER BY id`).results;
    for (const address of only) {
      if (!users.some((user) => user.email === address)) {
        warnings.push(`${address} has no account yet`);
      }
    }
    // One account that can't be copied must not cost the copies of the others.
    const notCopied = new Set<number>();
    for (const user of users) {
      const id = Number(user.id);
      try {
        const notes = readNotes(id);
        const data = exportData(user, notes);
        const { name, bytes } = buildExport(data);
        const file = `${id}-${name}`;
        writeFileSync(path.join(folder, file), bytes);
        const written = readFileSync(path.join(folder, file));
        const wrong = copyProblem(written, data);
        if (wrong) problems.push(`${file}: ${wrong}`);
        copies.set(id, notes);
        accounts.push({
          id,
          email: String(user.email),
          file,
          sha256: sha256(written),
          seq: notes.seq,
          layout: notes.layout,
          cells: notes.cells.length,
          history: notes.history.length,
          layouts: notes.layouts.length,
        });
      } catch (e) {
        notCopied.add(id);
        problems.push(
          `account ${id} (${user.email}) was not copied: ${e instanceof Error ? e.message : e}`,
        );
      }
    }

    // Made after the copies, so it holds at least what they hold.
    const scratch = only.length ? mkdtempSync(path.join(tmpdir(), "brain-dump-")) : folder;
    let dump: Buffer;
    try {
      wrangler("d1", "export", DATABASE, "--output", path.join(scratch, "database.sql"));
      dump = readFileSync(path.join(scratch, "database.sql"));
    } finally {
      if (scratch !== folder) rmSync(scratch, { recursive: true, force: true });
    }
    checkSql(dump, copies, warnings, problems);

    let size: number | null = null;
    try {
      size = databaseBytes();
    } catch (e) {
      problems.push(
        `the size of the database can't be read: ${e instanceof Error ? e.message : e}`,
      );
    }
    if (size !== null && size > 300 * MB) {
      warnings.push(`the database holds ${mb(size)} of the 500 MB a free database may hold`);
    }

    const summary: Summary = {
      format: "notatki-backup",
      version: 1,
      at: now.getTime(),
      epoch: String(meta?.value ?? ""),
      ...(only.length ? { only } : {}),
      accounts,
      sql: only.length ? null : { file: "database.sql", sha256: sha256(dump) },
      warnings,
      problems,
    };
    const before = lastSummary(root, names, warnings);
    if (before) {
      if (before.summary.epoch !== summary.epoch) {
        warnings.push(`the database was restored since the copy in ${before.folder}`);
      }
      for (const p of wentDown(before.summary, summary, notCopied)) {
        problems.push(`${p}, since the copy in ${before.folder}`);
      }
    }
    writeFileSync(path.join(folder, "summary.json"), JSON.stringify(summary, null, 2) + "\n");

    const total = readdirSync(folder).reduce((n, f) => n + statSync(path.join(folder, f)).size, 0);
    console.log(`Copy of ${accounts.length} account(s) in ${folder}, ${mb(total)}:`);
    for (const a of accounts) {
      console.log(
        `  ${a.id}  ${a.email}: ${a.cells} cells, ${a.history} versions, ${a.layouts} layouts`,
      );
    }
    if (size !== null) console.log(`The database holds ${mb(size)}; a free one may hold 500 MB.`);
    for (const w of warnings) console.log(`Note: ${w}.`);
    if (problems.length) {
      console.log("SOMETHING IS WRONG. Keep every earlier copy until this is cleared up:");
      for (const p of problems) console.log(`  ${p}.`);
      process.exitCode = 1;
    } else {
      const against = only.length ? "the whole database" : "database.sql";
      console.log(`Every copy was read back from the disk and checked against ${against}.`);
    }
  } catch (e) {
    console.error(`The copy in ${folder} is not complete.`);
    throw e;
  }
}

/** What the API answers to sync and layout: only the parts the commands use. */
interface Reply {
  cursor?: number;
  refused?: unknown[];
  version?: number;
}

type Post = (route: string, body: unknown) => Promise<{ status: number; body: Reply | null }>;

/**
 * Runs `work` with a session of the account that lasts a quarter of an hour at most, so what
 * the owner sends is saved by the app's API with the same checks and rules as a device's.
 */
async function asAccount<T>(user: Row, work: (post: Post) => Promise<T>): Promise<T> {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest("hex");
  const until = Date.now() + 15 * 60_000;
  sql(`INSERT INTO sessions (hash, user, expires) VALUES ('${hash}', ${user.id}, ${until})`);
  const post: Post = async (route, body) => {
    const res = await fetch(`${SITE}/api${route}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: SITE,
        cookie: `__Host-session=${token}`,
        "x-account": String(user.id),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  try {
    return await work(post);
  } finally {
    sql(`DELETE FROM sessions WHERE hash = '${hash}'`);
  }
}

/** Steps of at most 500 edits and well under the 1 MB a request may carry. */
function* steps(edits: ExportCell[]): Generator<ExportCell[]> {
  let step: ExportCell[] = [];
  let bytes = 0;
  for (const edit of edits) {
    const size = Buffer.byteLength(JSON.stringify(edit));
    if (step.length && (step.length === 500 || bytes + size > 800_000)) {
      yield step;
      step = [];
      bytes = 0;
    }
    step.push(edit);
    bytes += size;
  }
  if (step.length) yield step;
}

/** Sends edits as a device does. Returns how many the server refused (too long or broken). */
async function sendEdits(post: Post, user: Row, edits: ExportCell[]): Promise<number> {
  const [now] = sql(`SELECT seq, layout FROM users WHERE id = ${user.id}`).results;
  let cursor = Number(now.seq);
  let sent = 0;
  let refused = 0;
  for (const step of steps(edits)) {
    const body = { app: 1, user: Number(user.id), cursor, layoutVersion: Number(now.layout) };
    const reply = await post("/sync", { ...body, cells: step });
    if (reply.status !== 200) {
      const why =
        reply.status === 429
          ? " (as much as one account may save in a day: send again tomorrow)"
          : reply.status === 507
            ? " (the account keeps as much as it may: `room` gives it more)"
            : "";
      throw new Error(
        `The server answered ${reply.status}${why} after ${sent} of ${edits.length} edits. ` +
          `Sending again goes on from there: what was saved adds nothing.`,
      );
    }
    cursor = reply.body?.cursor ?? cursor;
    refused += reply.body?.refused?.length ?? 0;
    sent += step.length;
  }
  return refused;
}

const Copied = v.object({
  page: v.string(),
  row: v.string(),
  col: v.string(),
  value: v.string(),
  at: v.number(),
});

const CopyFile = v.object({
  format: v.literal("notatki-export"),
  exportedAt: v.number(),
  account: v.object({ email: v.string() }),
  layout: v.nullable(v.unknown()),
  cells: v.array(Copied),
  history: v.array(Copied),
  log: v.array(Copied),
});

/** The notes of a copy: a ZIP file the app, export or backup saved, or its notes.json. */
function readCopy(name: string) {
  const bytes = readFileSync(name);
  const json = name.endsWith(".zip") ? unzip(bytes).get("notes.json") : bytes;
  if (!json) throw new Error(`${name} has no notes.json.`);
  const parsed = v.safeParse(CopyFile, JSON.parse(new TextDecoder().decode(json)));
  if (!parsed.success) throw new Error(`${name} is not a copy of notes.`);
  return parsed.output;
}

/**
 * Every edit a copy knows, once each, newest first. In this order an older version stays a
 * version of its own: sent before a newer one typed on within ten minutes, it would grow into
 * it (see server/restore.test.ts).
 */
function editsOf(copy: ReturnType<typeof readCopy>): ExportCell[] {
  const once = new Map<string, ExportCell>();
  for (const { page, row, col, value, at } of [...copy.history, ...copy.cells, ...copy.log]) {
    once.set(JSON.stringify([page, row, col, at, value]), { page, row, col, value, at });
  }
  return [...once.values()].sort((a, b) => b.at - a.at);
}

async function run() {
  switch (command) {
    case "invite": {
      const code = randomBytes(16).toString("base64url");
      const hash = createHash("sha256").update(code).digest("hex");
      const only = params[0] ? email(params[0]) : "NULL";
      sql(`INSERT INTO invites (hash, email, created) VALUES ('${hash}', ${only}, ${Date.now()})`);
      console.log(`${SITE}/#invite=${code}`);
      break;
    }
    case "accounts": {
      const { results } = sql(
        `SELECT id, email, name, created, stored, room FROM users ORDER BY id`,
      );
      for (const user of results) {
        const since = new Date(Number(user.created)).toISOString().slice(0, 10);
        // 100 million unless `room` gave it more (STORED_LIMIT in server/allowance.ts).
        const room = Number(user.room ?? 100_000_000);
        const kept = `${millions(Number(user.stored))} of ${millions(room)} million characters`;
        console.log(`${user.id}  ${user.email}  ${user.name}  since ${since}  keeps ${kept}`);
      }
      break;
    }
    case "room": {
      const user = account(params[0]);
      const more = Number(params[1]);
      if (!Number.isInteger(more) || more <= 100) {
        throw new Error("Give the room in millions of characters, more than 100.");
      }
      sql(`UPDATE users SET room = ${more * 1_000_000} WHERE id = ${user.id}`);
      console.log(
        `${user.email} may now keep ${more} million characters. The free database holds ` +
          "500 MB for all accounts: `npx wrangler d1 info brain-dump` shows how much it holds.",
      );
      break;
    }
    case "export": {
      const user = account(params[0]);
      const target = file(params[1]);
      if (!target.endsWith(".zip")) throw new Error("Give a file name ending in .zip.");
      const notes = readNotes(Number(user.id));
      writeFileSync(target, buildExport(exportData(user, notes)).bytes);
      console.log(
        `${notes.cells.length} cells and ${notes.history.length} versions written to ${target}`,
      );
      break;
    }
    case "move": {
      const user = account(params[0]);
      const to = email(params[1]);
      const { ended, clockify } = openDoors(user.id);
      for (const statement of moveAccount(Number(user.id), to)) sql(statement);
      console.log(
        `${user.email} now signs in as ${params[1]!.toLowerCase()}; ${ended}` +
          (clockify ? " Clockify was disconnected: connect it again in the app." : ""),
      );
      break;
    }
    case "signout": {
      const user = account(params[0]);
      const { ended, clockify } = openDoors(user.id);
      for (const statement of signOutAccount(Number(user.id))) sql(statement);
      console.log(
        `${user.email}: ${ended}` +
          (clockify ? ` Clockify stays connected as ${clockify}; the app can disconnect it.` : ""),
      );
      break;
    }
    case "backup":
      if (!params[0]) throw new Error("Give the folder that keeps the copies.");
      backup(params[0], params.slice(1));
      break;
    case "layout": {
      const user = account(params[0]);
      const target = file(params[1]);
      const { version, layout } = currentLayout(user);
      if (!layout) throw new Error(`${user.email} has no layout yet.`);
      writeFileSync(target, JSON.stringify(layout, null, 2) + "\n");
      console.log(`Version ${version} of ${user.email}'s layout written to ${target}`);
      break;
    }
    case "setlayout": {
      const user = account(params[0]);
      const checked = checkLayout(JSON.parse(readFileSync(file(params[1]), "utf8")));
      if (!checked.ok) throw new Error(`Not a valid layout:\n${checked.errors.join("\n")}`);
      const base = Number(params[2]);
      if (!params[2] || !Number.isInteger(base) || base < 0) {
        throw new Error("Give the version this layout replaces (see the layout command).");
      }
      const before = currentLayout(user);
      if (before.version !== base) {
        throw new Error(
          `${user.email} is at version ${before.version}, not ${base}. Get it again with ` +
            `the layout command and bring your changes over.`,
        );
      }
      const hidden = before.layout ? hiddenParts(before.layout, checked.layout) : [];
      const withNotes = hidden.filter((part) => notesIn(user, part) > 0);
      if (withNotes.length && !sure) {
        console.log("These would be hidden, although they hold notes (which stay stored):");
        for (const part of withNotes) console.log(`  ${partName(part)}`);
        console.log("Add --yes to save it anyway.");
        process.exitCode = 1;
        break;
      }
      const reply = await asAccount(user, (post) =>
        post("/layout", { base, layout: checked.layout }),
      );
      if (reply.status === 409) {
        throw new Error(
          `Not saved: ${user.email}'s layout changed at the same moment (now version ` +
            `${reply.body?.version}). Get it again and compare.`,
        );
      }
      if (reply.status !== 200) throw new Error(`Not saved: the server answered ${reply.status}.`);
      console.log(`Saved as version ${reply.body?.version}. Devices load it at their next sync.`);
      break;
    }
    case "seed": {
      const user = account(params[0]);
      const rows = JSON.parse(readFileSync(file(params[1]), "utf8")) as StarterRows;
      const errors = checkStarter(currentLayout(user).layout, rows);
      if (errors.length) throw new Error(`Nothing added:\n${errors.join("\n")}`);
      const cells = starterCells(rows);
      const pages = [...new Set(cells.map(([page]) => quote(page)))].join(", ");
      const taken = new Set(
        sql(
          `SELECT DISTINCT page, row FROM cells WHERE user = ${user.id} AND page IN (${pages})`,
        ).results.map((r) => `${r.page}/${r.row}`),
      );
      const fresh = cells.filter(([page, row]) => !taken.has(`${page}/${row}`));
      if (!fresh.length) {
        console.log(`${user.email} has all these rows already.`);
        break;
      }
      const at = Date.now();
      const edits = fresh.map(([page, row, col, value]) => ({ page, row, col, value, at }));
      const refused = await asAccount(user, (post) => sendEdits(post, user, edits));
      if (refused) throw new Error(`The server refused ${refused} of the starter cells.`);
      console.log(
        `${fresh.length} cells added to ${user.email}. Devices load them at their next sync.`,
      );
      break;
    }
    case "import": {
      const copy = readCopy(file(params[0]));
      const user = account(params[1]);
      const edits = editsOf(copy);
      const { version, layout } = currentLayout(user);
      const made = new Date(copy.exportedAt).toLocaleString();
      console.log(
        `The copy of ${copy.account.email} made ${made} holds ${copy.cells.length} cells and ` +
          `${copy.history.length} versions: ${edits.length} edits for ${user.email}, newest ` +
          `first, in ${[...steps(edits)].length} step(s). What the account has adds nothing; ` +
          `a newer note is never overwritten.`,
      );
      const tables = !layout && copy.layout ? copy.layout : null;
      if (tables) console.log("The account has no tables yet: the copy's are saved first.");
      else if (copy.layout && !isDeepStrictEqual(copy.layout, layout)) {
        console.log(
          `The copy's tables differ from the account's (version ${version}), which stay. ` +
            `To use the copy's, save them with setlayout.`,
        );
      }
      if (!sure) {
        console.log("Nothing was sent. Add --yes to send it.");
        break;
      }
      const refused = await asAccount(user, async (post) => {
        if (tables) {
          const reply = await post("/layout", { base: version, layout: tables });
          if (reply.status !== 200) {
            throw new Error(`The tables were not saved: the server answered ${reply.status}.`);
          }
        }
        return sendEdits(post, user, edits);
      });
      console.log(
        `Sent ${edits.length - refused} edits to ${user.email}` +
          (refused ? `; the server refused ${refused} (too long or broken).` : ".") +
          " Devices load them at their next sync.",
      );
      if (refused) process.exitCode = 1;
      break;
    }
    case "budget": {
      const month = new Date().toISOString().slice(0, 7);
      const dollars = (millionths: unknown) => `$${(Number(millionths ?? 0) / 1e6).toFixed(2)}`;
      const [total] = sql(`SELECT spent, held FROM ai_month WHERE month = '${month}'`).results;
      console.log(`${month}: spent ${dollars(total?.spent)}, held ${dollars(total?.held)}.`);
      const { results } = sql(
        `SELECT u.email, sum(a.requests) AS requests, sum(a.cost) AS cost
         FROM ai_usage AS a JOIN users AS u ON u.id = a.user
         WHERE a.day LIKE '${month}-%' GROUP BY u.email ORDER BY u.email`,
      );
      for (const row of results) {
        console.log(`  ${row.email}: ${row.requests} requests, ${dollars(row.cost)}`);
      }
      if (params[0] !== "release") break;
      if (!sure) {
        console.log(
          "What is held belongs to calls still running or cut off. Compare with the usage page " +
            "of the Claude Console, then add --yes to give it back.",
        );
        process.exitCode = 1;
        break;
      }
      sql(`UPDATE ai_month SET held = 0 WHERE month = '${month}'`);
      console.log("Given back: the assistant may spend it again this month.");
      break;
    }
    case "epoch": {
      if (!sure) {
        console.log(
          "Only after the database was put back to an earlier state: every device then sends " +
            "all its notes again, so nothing typed since is lost; everyone signs in again, " +
            "every share link and open invite is switched off, and Clockify keys are removed. " +
            "Add --yes to do it.",
        );
        process.exitCode = 1;
        break;
      }
      for (const statement of AFTER_PUT_BACK) sql(statement);
      console.log(
        "Done. Everyone signs in again, and then each device sends all its notes again. " +
          "Every share link and open invite is off, and Clockify keys are removed: make new " +
          "links and invites, and connect Clockify again. A move made since that state has to " +
          "be made again.",
      );
      break;
    }
    default:
      console.log(
        "Commands: invite [email], accounts, room, export, move, signout, backup, layout, " +
          "setlayout, seed, import, epoch, budget.",
      );
      console.log("See the top of scripts/admin.ts.");
      process.exitCode = 1;
  }
}

try {
  await run();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
