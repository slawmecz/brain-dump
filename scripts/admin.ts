// Admin tasks for the hosted app. They go through Wrangler, so they need the Cloudflare login
// of the account that owns the database. The website itself has no admin pages.
//
//   npm run admin -- invite [email]          a link for one new account, valid two weeks
//   npm run admin -- accounts                who has an account
//   npm run admin -- export <email> <file.zip>
//       all notes of an account with their whole history, the same file the app saves
//   npm run admin -- move <email> <new>      the account signs in with another Google address
//   npm run admin -- signout <email>         ends the account's sessions on all devices
//   npm run admin -- backup <file>           the whole database as SQL
//   npm run admin -- layout <email> <file>   the account's tables and columns as they are now
//   npm run admin -- setlayout <email> <file> <version>
//       saves the layout in <file> as the account's next version, but only while the account
//       is still at <version>, so nothing changed in the meantime is overwritten
//   npm run admin -- seed <email> <file>     adds starter rows (names of yearly items) that
//       the account doesn't have yet; nothing typed is ever overwritten
//
// Add --local to use the local database of `npm run api` instead.

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkLayout, hiddenParts, type Layout } from "../src/core/layout.ts";
import { buildExport, type ExportCell } from "../src/export/build.ts";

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
  });
}

type Row = Record<string, string | number | null>;

function sql(query: string): { results: Row[] } {
  // Windows cuts a command line at 32 767 characters.
  if (query.length > 30_000) throw new Error("Query too long for one command.");
  const out = wrangler("d1", "execute", DATABASE, "--json", "--command", query);
  return JSON.parse(out)[0];
}

const STEP = 5000;

/** All rows of a query, read a step at a time, each step after the last row of the one before. */
function inSteps(query: (last: Row | undefined) => string): Row[] {
  const all: Row[] = [];
  let last: Row | undefined;
  do {
    const { results } = sql(query(last));
    all.push(...results);
    last = results.length === STEP ? results.at(-1) : undefined;
  } while (last);
  return all;
}

const exportCell = ({ page, row, col, value, at }: Row): ExportCell => ({
  page: String(page),
  row: String(row),
  col: String(col),
  value: String(value),
  at: Number(at),
});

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

/** How many filled cells a page, or a column of it ("page/column"), holds. */
function notesIn(user: Row, part: string): number {
  const [page, column] = part.split("/");
  const inColumn = column
    ? ` AND (col = ${quote(column)} OR col GLOB ${quote(`*:${column}`)})`
    : "";
  const [{ n }] = sql(
    `SELECT count(*) AS n FROM cells
     WHERE user = ${user.id} AND page = ${quote(page)} AND value <> ''${inColumn}`,
  ).results;
  return Number(n);
}

type Starter = { id: string; name: string; group?: string; show?: string };

const SHOW = ["auto", "count", "sum", "last", "progress"];

/** Starter rows must belong to the yearly tables of the layout and name their groups. */
function checkStarter(layout: Layout | null, rows: Record<string, Starter[]>): string[] {
  const errors: string[] = [];
  for (const [id, items] of Object.entries(rows)) {
    const page = layout?.pages.find((p) => p.id === id);
    if (page?.kind !== "items" && page?.kind !== "ledger") {
      errors.push(`"${id}" is not a yearly table of this layout`);
      continue;
    }
    const groups = (page.groups ?? []).map((g) => g.id);
    for (const item of items) {
      const at = `${id}/${item.id}`;
      if (!/^[a-z0-9_]{1,40}$/.test(item.id ?? "")) errors.push(`${at}: needs a short id`);
      if (!item.name?.trim()) errors.push(`${at}: needs a name`);
      if (groups.length ? !groups.includes(item.group ?? "") : item.group) {
        errors.push(`${at}: unknown group "${item.group ?? ""}"`);
      }
      if (item.show && !SHOW.includes(item.show)) errors.push(`${at}: unknown show "${item.show}"`);
    }
  }
  return errors;
}

/** The cells of starter rows: a name, a group, how months are summed up, and their order. */
function starterCells(rows: Record<string, Starter[]>): [string, string, string, string][] {
  const cells: [string, string, string, string][] = [];
  for (const [page, items] of Object.entries(rows)) {
    items.forEach((item, i) => {
      cells.push([page, item.id, "name", item.name]);
      if (item.group) cells.push([page, item.id, "group", item.group]);
      if (item.show) cells.push([page, item.id, "show", item.show]);
      cells.push([page, item.id, "order", String(i + 1)]);
    });
  }
  return cells;
}

function run() {
  switch (command) {
    case "invite": {
      const code = randomBytes(16).toString("base64url");
      const hash = createHash("sha256").update(code).digest("hex");
      const only = params[0] ? email(params[0]) : "NULL";
      sql(`INSERT INTO invites (hash, email, created) VALUES ('${hash}', ${only}, ${Date.now()})`);
      console.log(`${SITE}/?invite=${code}`);
      break;
    }
    case "accounts": {
      const { results } = sql(`SELECT id, email, name, created FROM users ORDER BY id`);
      for (const user of results) {
        const since = new Date(Number(user.created)).toISOString().slice(0, 10);
        console.log(`${user.id}  ${user.email}  ${user.name}  since ${since}`);
      }
      break;
    }
    case "export": {
      const user = account(params[0]);
      const target = file(params[1]);
      if (!target.endsWith(".zip")) throw new Error("Give a file name ending in .zip.");
      const { version, layout } = currentLayout(user);
      const layouts = sql(
        `SELECT version, at, body FROM layouts WHERE user = ${user.id} ORDER BY version`,
      ).results.map((l) => ({
        version: Number(l.version),
        at: Number(l.at),
        layout: JSON.parse(String(l.body)) as unknown,
      }));
      // By change number, as devices sync: a cell changed in the meantime comes again later,
      // so none is missed, and the last one read is the newest.
      const changed = inSteps(
        (last) =>
          `SELECT page, row, col, value, at, seq FROM cells
           WHERE user = ${user.id} AND seq > ${last?.seq ?? -1}
           ORDER BY seq LIMIT ${STEP}`,
      );
      const cells = [
        ...new Map(changed.map((c) => [JSON.stringify([c.page, c.row, c.col]), c])).values(),
      ];
      const history = inSteps((last) => {
        const seq = last?.seq ?? -1;
        return `SELECT id, page, row, col, value, at, seq FROM history
                WHERE user = ${user.id} AND seq >= ${seq} AND (seq > ${seq} OR id > ${last?.id ?? 0})
                ORDER BY seq, id LIMIT ${STEP}`;
      });
      const { bytes } = buildExport({
        exportedAt: Date.now(),
        account: { id: Number(user.id), email: String(user.email), name: String(user.name) },
        layout,
        layoutVersion: version,
        layouts,
        cells: cells.map(exportCell),
        history: history.map(exportCell),
        historyComplete: true,
        log: [],
      });
      writeFileSync(target, bytes);
      console.log(`${cells.length} cells and ${history.length} versions written to ${target}`);
      break;
    }
    case "move": {
      const user = account(params[0]);
      const to = email(params[1]);
      sql(`UPDATE users SET email = ${to} WHERE id = ${user.id}`);
      console.log(`${user.email} now signs in as ${params[1]!.toLowerCase()}.`);
      break;
    }
    case "signout": {
      const user = account(params[0]);
      const [{ n }] = sql(`SELECT count(*) AS n FROM sessions WHERE user = ${user.id}`).results;
      sql(`DELETE FROM sessions WHERE user = ${user.id}`);
      console.log(`Ended ${n} session(s) of ${user.email}.`);
      break;
    }
    case "backup": {
      const target = file(params[0]);
      wrangler("d1", "export", DATABASE, "--output", target);
      console.log(`Database saved to ${target}`);
      break;
    }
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
        for (const part of withNotes) console.log(`  ${part}`);
        console.log("Add --yes to save it anyway.");
        process.exitCode = 1;
        break;
      }
      const version = base + 1;
      const body = JSON.stringify(checked.layout);
      sql(
        `INSERT INTO layouts (user, version, body, at)
         SELECT id, ${version}, ${quote(body)}, ${Date.now()} FROM users
         WHERE id = ${user.id} AND layout = ${base}`,
      );
      sql(
        `UPDATE users SET layout = ${version}
         WHERE id = ${user.id} AND layout = ${base}
           AND EXISTS (SELECT 1 FROM layouts WHERE user = ${user.id} AND version = ${version})`,
      );
      const after = currentLayout(user);
      if (after.version !== version || JSON.stringify(after.layout) !== body) {
        throw new Error(
          `Not saved: ${user.email}'s layout changed at the same moment (now version ` +
            `${after.version}). Get it again and compare.`,
        );
      }
      console.log(`Saved as version ${version}. Devices load it at their next sync.`);
      break;
    }
    case "seed": {
      const user = account(params[0]);
      const rows = JSON.parse(readFileSync(file(params[1]), "utf8")) as Record<string, Starter[]>;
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
      // Change numbers are taken first, so a device syncing meanwhile can't miss a cell.
      const [{ seq }] = sql(
        `UPDATE users SET seq = seq + ${fresh.length} WHERE id = ${user.id} RETURNING seq`,
      ).results;
      const first = Number(seq) - fresh.length + 1;
      const at = Date.now();
      for (let i = 0; i < fresh.length; i += 100) {
        const chunk = fresh.slice(i, i + 100);
        const cell = ([page, row, col, value]: (typeof fresh)[number]) =>
          `${user.id}, ${quote(page)}, ${quote(row)}, ${quote(col)}, ${quote(value)}, ${at}`;
        const saved = chunk.map((c, j) => `(${cell(c)}, ${first + i + j})`);
        sql(
          `INSERT INTO cells (user, page, row, col, value, at, seq)
           VALUES ${saved.join(", ")} ON CONFLICT DO NOTHING`,
        );
        sql(
          `INSERT INTO history (user, page, row, col, value, at)
           VALUES ${chunk.map((c) => `(${cell(c)})`).join(", ")}`,
        );
      }
      console.log(
        `${fresh.length} cells added to ${user.email}. Devices load them at their next sync.`,
      );
      break;
    }
    default:
      console.log(
        "Commands: invite [email], accounts, export, move, signout, backup, layout, setlayout, seed.",
      );
      console.log("See the top of scripts/admin.ts.");
      process.exitCode = 1;
  }
}

try {
  run();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
