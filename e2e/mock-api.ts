import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import type { Layout } from "../src/core/layout";
import { demoCells, demoLayout } from "./demo.ts";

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

/** The demo account: the demo notebook, every version of every cell and every layout. */
class Account {
  cells = new Map<string, Cell & { seq: number }>();
  history: Version[] = [];
  layouts = [{ version: 1, at: Date.now() - 86_400_000, layout: demoLayout }];
  seq = 0;

  constructor() {
    const now = new Date();
    for (const [page, row, col, value] of demoCells(now.getFullYear(), now.getMonth() + 1)) {
      this.put({ page, row, col, value, at: this.layouts[0].at });
    }
  }

  get layout() {
    return this.layouts.at(-1)!;
  }

  put(cell: Cell) {
    const key = `${cell.page}|${cell.row}|${cell.col}`;
    const old = this.cells.get(key);
    this.history.push({ ...cell, id: this.history.length + 1, seq: ++this.seq });
    if (old && old.at > cell.at) return;
    this.cells.set(key, { ...cell, seq: this.seq });
  }

  saveLayout(layout: Layout) {
    this.layouts.push({ version: this.layout.version + 1, at: Date.now(), layout });
    return this.layout.version;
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
 * "demo" to a name of its own; the others share one.
 */
export function mockApi(): Plugin {
  const accounts = new Map<string, Account>();
  const accountOf = (req: IncomingMessage) => {
    const name = /(?:^|;\s*)demo=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "";
    let account = accounts.get(name);
    if (!account) accounts.set(name, (account = new Account()));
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
        const account = accountOf(req);
        const url = new URL(req.url ?? "/", "http://demo");
        const query = (name: string, otherwise: number) =>
          Number(url.searchParams.get(name) ?? otherwise);

        if (url.pathname === "/me") {
          return send(res, 200, {
            user: { id: 1, email: "demo@example.com", name: "Demo", ai: true },
          });
        }
        if (url.pathname === "/sync" && req.method === "POST") {
          const body = JSON.parse(await read(req)) as {
            cursor: number;
            layoutVersion: number;
            cells: Cell[];
          };
          for (const cell of body.cells) account.put(cell);
          const newer = [...account.cells.values()]
            .filter((c) => c.seq > body.cursor)
            .map(({ seq: _, ...cell }) => cell);
          const { version, layout } = account.layout;
          return send(res, 200, {
            cursor: account.seq,
            cells: newer,
            more: false,
            epoch: "demo",
            layout: body.layoutVersion < version ? { version, data: layout } : undefined,
          });
        }
        if (url.pathname === "/assistant" && req.method === "POST") {
          // A stand-in that knows two requests, enough to try the panel without an API key.
          const { chat, today } = JSON.parse(await read(req)) as {
            chat: { text: string }[];
            today: string;
          };
          const said = chat.at(-1)?.text ?? "";
          if (/wpisz|write/i.test(said)) {
            const was = account.cells.get(`log|${today}|hours`)?.value ?? "";
            account.put({ page: "log", row: today, col: "hours", value: "7", at: Date.now() });
            return send(res, 200, {
              reply: "Wpisałem 7 godzin na dziś.",
              changed: false,
              notes: [{ page: "log", row: today, col: "hours", value: "7", was }],
            });
          }
          if (!/większe|bigger/i.test(said)) {
            return send(res, 200, {
              reply: "W wersji pokazowej umiem tylko powiększyć litery i wpisać godziny na dziś.",
              changed: false,
            });
          }
          const { version, layout } = account.layout;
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
        if (url.pathname === "/layout/restore" && req.method === "POST") {
          const { base, version } = JSON.parse(await read(req)) as {
            base: number;
            version: number;
          };
          if (version >= base) return send(res, 400, { error: "bad request" });
          if (base !== account.layout.version) {
            return send(res, 409, { version: account.layout.version });
          }
          const old = account.layouts.find((l) => l.version === version);
          if (!old) return send(res, 404, { error: "not found" });
          return send(res, 200, { version: account.saveLayout(old.layout) });
        }
        send(res, 404, { error: "not found" });
      });
    },
  };
}
