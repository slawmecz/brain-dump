import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { demoCells, demoLayout } from "./demo.ts";

interface Cell {
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
}

/**
 * Stands in for the real API in `npm run demo` and the browser tests:
 * one signed-in user with the demo notebook, kept in memory.
 */
export function mockApi(): Plugin {
  const cells = new Map<string, Cell & { seq: number }>();
  let seq = 0;
  let layout = demoLayout;
  let layoutVersion = 1;

  const put = (cell: Cell) => {
    const key = `${cell.page}|${cell.row}|${cell.col}`;
    const old = cells.get(key);
    if (old && old.at > cell.at) return;
    cells.set(key, { ...cell, seq: ++seq });
  };

  const now = new Date();
  for (const [page, row, col, value] of demoCells(now.getFullYear(), now.getMonth() + 1)) {
    put({ page, row, col, value, at: 1 });
  }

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
        if (req.url === "/me") {
          return send(res, 200, {
            user: { id: 1, email: "demo@example.com", name: "Demo", ai: true },
          });
        }
        if (req.url === "/sync" && req.method === "POST") {
          const body = JSON.parse(await read(req)) as {
            cursor: number;
            layoutVersion: number;
            cells: Cell[];
          };
          for (const cell of body.cells) put(cell);
          const newer = [...cells.values()]
            .filter((c) => c.seq > body.cursor)
            .map(({ seq: _, ...cell }) => cell);
          return send(res, 200, {
            cursor: seq,
            cells: newer,
            more: false,
            epoch: "demo",
            layout:
              body.layoutVersion < layoutVersion
                ? { version: layoutVersion, data: layout }
                : undefined,
          });
        }
        if (req.url === "/assistant" && req.method === "POST") {
          // A stand-in that knows one request, enough to try the panel without an API key.
          const { chat } = JSON.parse(await read(req)) as { chat: { text: string }[] };
          if (!/większe|bigger/i.test(chat.at(-1)?.text ?? "")) {
            return send(res, 200, {
              reply: "W wersji pokazowej umiem tylko powiększyć litery.",
              changed: false,
            });
          }
          layout = { ...layout, fontSize: Math.min(40, layout.fontSize + 4) };
          layoutVersion += 1;
          return send(res, 200, { reply: "Powiększyłem litery.", changed: true });
        }
        send(res, 404, { error: "not found" });
      });
    },
  };
}
