// Admin tasks for the hosted app. They go through Wrangler, so they need the Cloudflare login
// of the account that owns the database. The website itself has no admin pages.
//
//   npm run admin -- invite [email]          a link for one new account, valid two weeks
//   npm run admin -- accounts                who has an account
//   npm run admin -- export <email> <file>   all notes of an account, with their history
//   npm run admin -- move <email> <new>      the account signs in with another Google address
//   npm run admin -- signout <email>         ends the account's sessions on all devices
//   npm run admin -- backup <file>           the whole database as SQL
//
// Add --local to use the local database of `npm run api` instead.

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SITE = process.env.SITE ?? "https://notes.slawek.page";
const DATABASE = "brain-dump";
const WRANGLER = fileURLToPath(
  new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url),
);

const args = process.argv.slice(2);
const where = args.includes("--local") ? "--local" : "--remote";
const [command, ...params] = args.filter((a) => a !== "--local");

function wrangler(...words: string[]): string {
  return execFileSync(process.execPath, [WRANGLER, ...words, where], {
    encoding: "utf8",
    maxBuffer: 1 << 30,
    stdio: ["inherit", "pipe", "inherit"],
  });
}

type Row = Record<string, string | number | null>;

function sql(query: string): { results: Row[] } {
  const out = wrangler("d1", "execute", DATABASE, "--json", "--command", query);
  return JSON.parse(out)[0];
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
  if (!path) throw new Error("Give the file to write to.");
  return path;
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
      const layout = sql(
        `SELECT body FROM layouts WHERE user = ${user.id} ORDER BY version DESC LIMIT 1`,
      ).results[0];
      const cells = sql(
        `SELECT page, row, col, value, at FROM cells WHERE user = ${user.id} ORDER BY page, row, col`,
      ).results;
      const history = sql(
        `SELECT page, row, col, value, at FROM history WHERE user = ${user.id} ORDER BY at`,
      ).results;
      const notes = {
        exported: new Date().toISOString(),
        account: { email: user.email, name: user.name },
        layout: layout ? JSON.parse(String(layout.body)) : null,
        cells,
        history,
      };
      writeFileSync(target, JSON.stringify(notes, null, 1));
      console.log(
        `${cells.length} cells and ${history.length} earlier versions written to ${target}`,
      );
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
    default:
      console.log("Commands: invite [email], accounts, export, move, signout, backup.");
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
