import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { dayKey } from "../src/core/dates.ts";
import { keepNumbers, numbersOf, type Layout } from "../src/core/layout.ts";
import { sharedView } from "../src/core/share.ts";
import { newRowId } from "../src/core/sheet.ts";
import { isStarterCell } from "../src/core/starters.ts";
import { demoNotebook, demoProjects } from "./demo.ts";

interface Cell {
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
}

interface Version extends Cell {
  id: number;
  seq: number;
}

interface Link {
  id: string;
  page: string;
  label: string;
  made: number;
  revoked: number | null;
  opened: string;
}

/** The key a stand-in Clockify takes, its projects, and their minutes of work today, yesterday... */
export const CLOCKIFY_KEY = "demo-clockify-key";
const CLOCKIFY_PROJECTS = [
  { id: "c0ffee01", name: "Doktorat" },
  { id: "c0ffee02", name: "Seminarium" },
];
const CLOCKIFY_MINUTES: Record<string, number[]> = { c0ffee01: [90, 150], c0ffee02: [45] };

/**
 * A demo account: the demo notebook, every version of every cell and every layout. A new one
 * has no layout yet, so its first screen asks what it starts with; a "projects" one holds a
 * notebook of projects used for a year.
 */
class Account {
  cells = new Map<string, Cell & { seq: number }>();
  history: Version[] = [];
  layouts: { version: number; at: number; layout: Layout }[] = [];
  seq = 0;
  clockify: { name: string; checked: number; problem: string } | null = null;
  /** After "Sign out" /me answers 401, as the real server does for a device with no session. */
  signedOut = false;

  constructor(kind: "tables" | "projects" | "new") {
    if (kind === "new") return;
    const { layout, cells } = kind === "projects" ? demoProjects() : demoNotebook();
    this.layouts = [{ version: 1, at: Date.now() - 86_400_000, layout }];
    for (const [page, row, col, value] of cells) {
      this.put({ page, row, col, value, at: this.layouts[0].at });
    }
  }

  get layout() {
    return this.layouts.at(-1);
  }

  put(cell: Cell) {
    const key = `${cell.page}|${cell.row}|${cell.col}`;
    const old = this.cells.get(key);
    this.history.push({ ...cell, id: this.history.length + 1, seq: ++this.seq });
    if (old && old.at > cell.at) return;
    this.cells.set(key, { ...cell, seq: this.seq });
  }

  /** As the real server: the hours of the last 35 days in each journal linked to Clockify. */
  readHours() {
    const layout = this.layout?.layout;
    if (!this.clockify || !layout) return;
    this.clockify.checked = Date.now();
    const today = new Date();
    for (const page of layout.pages) {
      if (page.kind !== "project" || page.hidden || !page.clockify) continue;
      const journal = page.sections.find((s) => s.kind === "journal" && !s.hidden);
      if (!journal?.fields?.some((f) => f.id === "hours")) continue;
      for (let ago = 0; ago < 35; ago++) {
        const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ago);
        const day = dayKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
        // Nothing before the first day of a project that starts later.
        if (page.starts && day < page.starts) continue;
        const minutes = CLOCKIFY_MINUTES[page.clockify]?.[ago] ?? 0;
        const clock = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
        const value = minutes ? clock : "";
        if ((this.cells.get(`${page.id}|${day}|hours`)?.value ?? "") !== value) {
          this.put({ page: page.id, row: day, col: "hours", value, at: Date.now() });
        }
      }
    }
  }

  /** What a link to `page` shows, as the real server builds it; null for no shown project. */
  shared(page: string) {
    const layout = this.layout?.layout;
    const cells = [...this.cells.values()].filter((c) => c.page === page);
    return layout ? sharedView(layout, page, cells) : null;
  }

  /** Whether the account holds notes, besides the rows a new paper calendar starts with. */
  holdsNotes() {
    return [...this.cells.values()].some(
      (c) => c.value !== "" && !isStarterCell(c.page, c.row, c.col, c.value),
    );
  }

  /** As the real server: numbers already typed are read as they were typed. */
  saveLayout(next: Layout) {
    const before = this.layout?.layout;
    const kept = before ? keepNumbers(before, next) : next;
    const layout = numbersOf(kept) === numbersOf(next) || this.holdsNotes() ? kept : next;
    const version = (this.layout?.version ?? 0) + 1;
    this.layouts.push({ version, at: Date.now(), layout });
    return version;
  }

  /** The version of the same cell just before `v`, as the real server finds it. */
  before(v: Version) {
    const same = this.history.filter(
      (h) =>
        h.page === v.page &&
        h.row === v.row &&
        h.col === v.col &&
        (h.at < v.at || (h.at === v.at && h.id < v.id)),
    );
    const last = same.sort((a, b) => a.at - b.at || a.id - b.id).at(-1);
    return last ? { id: last.id, value: last.value, at: last.at } : null;
  }
}

/**
 * Stands in for the real API in `npm run demo` and the browser tests: one signed-in user with
 * the demo notebook, kept in memory. A test that needs an account of its own sets the cookie
 * "demo" to a name of its own; the others share one. A name that starts with "new-" makes an
 * account with nothing in it yet, and one that starts with "projects-" an account with a
 * notebook of projects.
 */
export function mockApi(): Plugin {
  const accounts = new Map<string, Account>();
  /** Share links of every account, by key (the real server keeps the key's hash only). */
  const links = new Map<string, { account: Account; link: Link }>();
  const accountOf = (req: IncomingMessage) => {
    const name = /(?:^|;\s*)demo=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "";
    let account = accounts.get(name);
    const kind = name.startsWith("new-")
      ? "new"
      : name.startsWith("projects-")
        ? "projects"
        : "tables";
    if (!account) accounts.set(name, (account = new Account(kind)));
    return account;
  };

  const read = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => resolve(body));
    });

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body));
  };

  return {
    name: "mock-api",
    configureServer(server) {
      server.middlewares.use("/api", async (req, res) => {
        const url = new URL(req.url ?? "/", "http://demo");
        // The page a share link opens: no account, only the key.
        if (url.pathname === "/share") {
          const found = links.get(String(req.headers["share-key"]));
          const view = found && !found.link.revoked && found.account.shared(found.link.page);
          res.setHeader("cache-control", "no-store");
          res.setHeader("x-robots-tag", "noindex");
          if (!view) return send(res, 404, { error: "not found" });
          found.link.opened = new Date().toISOString().slice(0, 10);
          return send(res, 200, view);
        }
        const account = accountOf(req);
        const query = (name: string, otherwise: number) =>
          Number(url.searchParams.get(name) ?? otherwise);

        if (url.pathname === "/logout" && req.method === "POST") {
          account.signedOut = true;
          res.statusCode = 204;
          return res.end();
        }
        if (url.pathname === "/me") {
          if (account.signedOut) return send(res, 401, {});
          return send(res, 200, {
            user: { id: 1, email: "demo@example.com", name: "Demo", ai: true },
          });
        }
        // Every request must name the account of its tab, so the tests notice one that doesn't.
        // (The real server asks an app that names none to update, and still takes its sync.)
        if (req.headers["x-account"] !== "1") return send(res, 401, { error: "other account" });
        if (url.pathname === "/sync" && req.method === "POST") {
          const body = JSON.parse(await read(req)) as {
            cursor: number;
            layoutVersion: number;
            cells: Cell[];
          };
          for (const cell of body.cells) account.put(cell);
          account.readHours();
          const newer = [...account.cells.values()]
            .filter((c) => c.seq > body.cursor)
            .map(({ seq: _, ...cell }) => cell);
          const current = account.layout;
          return send(res, 200, {
            cursor: account.seq,
            cells: newer,
            more: false,
            epoch: "demo",
            layout:
              current && body.layoutVersion < current.version
                ? { version: current.version, data: current.layout }
                : undefined,
          });
        }
        if (url.pathname === "/layout" && req.method === "POST") {
          const { base, layout } = JSON.parse(await read(req)) as { base: number; layout: Layout };
          const version = account.layout?.version ?? 0;
          if (base !== version) return send(res, 409, { version });
          account.saveLayout(layout);
          const saved = account.layout!;
          return send(res, 200, { version: saved.version, layout: saved.layout });
        }
        if (url.pathname === "/assistant" && req.method === "POST") {
          // A stand-in that knows three requests, enough to try the panel without an API key.
          const { chat, today } = JSON.parse(await read(req)) as {
            chat: { text: string }[];
            today: string;
          };
          const said = chat.at(-1)?.text ?? "";
          const pages = account.layout?.layout.pages ?? [];
          const project = pages.find((p) => p.kind === "project");
          if (/wpisz|write/i.test(said) && project) {
            // In a notebook of projects: today's note in the first project, and a to-do.
            const notes = [
              { page: project.id, row: today, col: "text", value: "Pomiary" },
              { page: pages[0].id, row: newRowId(), col: "task", value: "Oddać raport" },
            ].map((note) => ({
              ...note,
              was: account.cells.get(`${note.page}|${note.row}|${note.col}`)?.value ?? "",
            }));
            for (const { was: _, ...note } of notes) account.put({ ...note, at: Date.now() });
            return send(res, 200, {
              reply: "Wpisałem notatkę na dziś i dopisałem zadanie.",
              changed: false,
              notes,
            });
          }
          if (/wpisz|write/i.test(said)) {
            const was = account.cells.get(`log|${today}|hours`)?.value ?? "";
            account.put({ page: "log", row: today, col: "hours", value: "7", at: Date.now() });
            return send(res, 200, {
              reply: "Wpisałem 7 godzin na dziś.",
              changed: false,
              notes: [{ page: "log", row: today, col: "hours", value: "7", was }],
            });
          }
          const table = /dodaj tabel|add a table/i.test(said);
          if (!table && !/większe|bigger/i.test(said)) {
            return send(res, 200, {
              reply:
                "W wersji pokazowej umiem tylko powiększyć litery, dodać tabelę i wpisać godziny na dziś.",
              changed: false,
            });
          }
          if (!account.layout) return send(res, 404, { error: "not found" });
          const { version, layout } = account.layout;
          if (table) {
            // A new tab at the end, as the assistant adds one.
            const base = account.saveLayout({
              ...layout,
              pages: [
                ...layout.pages,
                {
                  id: "pressure",
                  kind: "days",
                  title: "Ciśnienie",
                  fields: [
                    { id: "morning", label: "Rano", type: "number" },
                    { id: "evening", label: "Wieczór", type: "number" },
                  ],
                },
              ],
            });
            return send(res, 200, {
              reply: "Dodałem tabelę Ciśnienie.",
              changed: true,
              undo: { base, version },
            });
          }
          const fontSize = Math.min(40, layout.fontSize + 4);
          const base = account.saveLayout({ ...layout, fontSize });
          return send(res, 200, {
            reply: "Powiększyłem litery.",
            changed: true,
            undo: { base, version },
          });
        }
        if (url.pathname === "/changes") {
          const seq = query("before", Infinity);
          const id = query("id", 0);
          const older = account.history
            .filter((h) => h.seq < seq || (h.seq === seq && h.id < id))
            .sort((a, b) => b.seq - a.seq || b.id - a.id);
          return send(res, 200, {
            changes: older.slice(0, 50).map((h) => ({ ...h, before: account.before(h) })),
            more: older.length > 50,
          });
        }
        if (url.pathname === "/history") {
          const seq = query("after", 0);
          const id = query("id", 0);
          const newer = account.history
            .filter((h) => h.seq > seq || (h.seq === seq && h.id > id))
            .sort((a, b) => a.seq - b.seq || a.id - b.id);
          return send(res, 200, { versions: newer.slice(0, 500), more: newer.length > 500 });
        }
        if (url.pathname.startsWith("/version/")) {
          const found = account.history.find((h) => h.id === Number(url.pathname.slice(9)));
          return found ? send(res, 200, found) : send(res, 404, { error: "not found" });
        }
        if (url.pathname === "/layouts") {
          const older = account.layouts
            .filter((l) => l.version < query("before", Infinity))
            .reverse();
          return send(res, 200, {
            layouts: older.slice(0, 10),
            more: older.length > 10,
            older: older[10] ?? null,
          });
        }
        if (url.pathname === "/share-links" && req.method === "POST") {
          const body = JSON.parse(await read(req)) as { page: string; label: string };
          const label = body.label.trim();
          if (!label || label.length > 60) return send(res, 400, { error: "bad request" });
          if (!account.shared(body.page)) return send(res, 400, { error: "not a project" });
          const mine = [...links.values()].filter((l) => l.account === account);
          if (mine.filter((l) => !l.link.revoked).length >= 10) {
            return send(res, 429, { error: "too many" });
          }
          const key = randomBytes(16).toString("base64url");
          const id = createHash("sha256").update(key).digest("hex");
          const link = { id, page: body.page, label, made: Date.now(), revoked: null, opened: "" };
          links.set(key, { account, link });
          return send(res, 200, { key, link });
        }
        if (url.pathname === "/share-links") {
          const mine = [...links.values()].filter((l) => l.account === account);
          return send(res, 200, { links: mine.map((l) => l.link).sort((a, b) => b.made - a.made) });
        }
        if (url.pathname === "/share-links/off" && req.method === "POST") {
          const { id } = JSON.parse(await read(req)) as { id: string };
          const found = [...links.values()].find(
            (l) => l.account === account && l.link.id === id && !l.link.revoked,
          );
          if (!found) return send(res, 404, { error: "not found" });
          found.link.revoked = Date.now();
          return send(res, 200, { ok: true });
        }
        if (url.pathname === "/clockify" && req.method === "POST") {
          const { key } = JSON.parse(await read(req)) as { key: string };
          if (key.trim() !== CLOCKIFY_KEY) return send(res, 502, { error: "refused" });
          account.clockify = { name: "Demo", checked: 0, problem: "" };
          return send(res, 200, { name: "Demo" });
        }
        if (url.pathname === "/clockify") {
          const { clockify } = account;
          return send(res, 200, clockify ? { connected: true, ...clockify } : { connected: false });
        }
        if (url.pathname === "/clockify/off" && req.method === "POST") {
          account.clockify = null;
          return send(res, 200, { ok: true });
        }
        if (url.pathname === "/clockify/projects") {
          if (!account.clockify) return send(res, 404, { error: "not connected" });
          return send(res, 200, { projects: CLOCKIFY_PROJECTS });
        }
        if (url.pathname === "/layout/restore" && req.method === "POST") {
          const { base, version } = JSON.parse(await read(req)) as {
            base: number;
            version: number;
          };
          if (version >= base) return send(res, 400, { error: "bad request" });
          const current = account.layout?.version ?? 0;
          if (base !== current) return send(res, 409, { version: current });
          const old = account.layouts.find((l) => l.version === version);
          if (!old) return send(res, 404, { error: "not found" });
          return send(res, 200, { version: account.saveLayout(old.layout) });
        }
        send(res, 404, { error: "not found" });
      });
    },
  };
}
