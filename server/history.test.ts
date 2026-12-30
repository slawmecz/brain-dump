import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { starterLayout } from "../src/core/layout";
import { signIn, signUp, testApp, type TestApp } from "./test-helpers";

interface Reply {
  cursor: number;
  cells: { page: string; row: string; col: string; value: string; at: number }[];
}

const MIN = 60_000;

const cell = (value: string, at: number, row = "2027-01-05") => ({
  page: "log",
  row,
  col: "note",
  value,
  at,
});

type Cell = ReturnType<typeof cell>;

/** An account with three devices. The server clock is an hour past `start`. */
async function devices(t: TestApp) {
  const start = t.clock.now;
  t.clock.now += 60 * MIN;
  const { browser: laptop, user } = await signUp(t);
  const phone = await signIn(t);
  const tablet = await signIn(t);
  const push = (device: typeof laptop, cells: Cell[], cursor = 0) =>
    device.json<Reply>("/sync", { app: 1, user: user.id, cursor, layoutVersion: 0, cells });
  return { start, laptop, phone, tablet, user, push };
}

async function versions(): Promise<string[]> {
  const { results } = await env.DB.prepare(`SELECT value FROM history ORDER BY at, id`).all<{
    value: string;
  }>();
  return results.map((r) => r.value);
}

describe("history", () => {
  it("keeps a note that was overwritten three minutes later", async () => {
    const t = testApp();
    const { start, laptop, push } = await devices(t);
    await push(laptop, [cell("Dentist on 12 March, bring the results", start)]);
    await push(laptop, [cell("x", start + 3 * MIN)]);
    expect(await versions()).toEqual(["Dentist on 12 March, bring the results", "x"]);
  });

  it("keeps a note that was cleared nine minutes later", async () => {
    const t = testApp();
    const { start, laptop, push } = await devices(t);
    await push(laptop, [cell("Call the garage", start)]);
    await push(laptop, [cell("", start + 9 * MIN)]);
    expect(await versions()).toEqual(["Call the garage", ""]);
  });

  it("keeps an hour of edits that was then wiped", async () => {
    const t = testApp();
    const { start, laptop, push } = await devices(t);
    const texts = [
      "Call",
      "Call Ben",
      "Ben said no",
      "Ben said no, try Ann",
      "Ann: yes",
      "Ann: yes, Friday 10:00",
      "Moved to Monday",
      "",
    ];
    for (const [i, text] of texts.entries()) {
      await push(laptop, [cell(text, start + i * 9 * MIN)]);
    }
    // Typing on within ten minutes grows a version; everything else is a version of its own.
    const kept = await versions();
    expect(kept).toEqual([
      "Call Ben",
      "Ben said no, try Ann",
      "Ann: yes, Friday 10:00",
      "Moved to Monday",
      "",
    ]);
    for (const text of texts) expect(kept.some((v) => v.startsWith(text))).toBe(true);
  });

  it("keeps typing on as one version", async () => {
    const t = testApp();
    const { start, laptop, push } = await devices(t);
    await push(laptop, [cell("D", start)]);
    await push(laptop, [cell("Dentist", start + 2 * MIN)]);
    await push(laptop, [cell("Dentist at 9", start + 15 * MIN)]);
    expect(await versions()).toEqual(["Dentist", "Dentist at 9"]);
  });

  it("keeps the text of the device that lost", async () => {
    const t = testApp();
    const { start, laptop, phone, push } = await devices(t);
    await push(laptop, [cell("written on the laptop", start)]);
    await push(phone, [cell("written on the phone", start + 5 * MIN)]);
    expect(await versions()).toEqual(["written on the laptop", "written on the phone"]);
  });

  it("lets an older edit that arrives late replace nothing", async () => {
    const t = testApp();
    const { start, laptop, phone, push } = await devices(t);
    await push(laptop, [cell("laptop at 10:00", start)]);
    await push(laptop, [cell("laptop at 10:30", start + 30 * MIN)]);
    const reply = await push(phone, [cell("phone at 10:03", start + 3 * MIN)]);
    expect(await versions()).toEqual(["laptop at 10:00", "phone at 10:03", "laptop at 10:30"]);
    expect(reply.cells).toMatchObject([cell("laptop at 10:30", start + 30 * MIN)]);
  });

  it("keeps three versions when three devices edit within ten minutes", async () => {
    const t = testApp();
    const { start, laptop, phone, tablet, push } = await devices(t);
    await push(laptop, [cell("one", start)]);
    await push(phone, [cell("two", start + 4 * MIN)]);
    await push(tablet, [cell("three", start + 8 * MIN)]);
    expect(await versions()).toEqual(["one", "two", "three"]);
  });

  it.each(["oldest first", "newest first"])(
    "keeps several versions of a cell sent together, %s",
    async (order) => {
      const t = testApp();
      const { start, laptop, push } = await devices(t);
      await push(laptop, [cell("Den", start)]);
      const sent = [
        cell("Dent", start + MIN),
        cell("Dentist", start + 2 * MIN),
        cell("Garage", start + 4 * MIN),
      ];
      await push(laptop, order === "oldest first" ? sent : sent.reverse());
      expect(await versions()).toEqual(["Dent", "Dentist", "Garage"]);
    },
  );

  it("changes nothing when the same edits are sent again", async () => {
    const t = testApp();
    const { start, laptop, phone, push } = await devices(t);
    const sent = [cell("a", start), cell("b", start + MIN, "2027-01-06")];
    await push(laptop, sent);
    const all = `SELECT id, page, row, col, value, at, seq FROM history ORDER BY id`;
    const before = (await env.DB.prepare(all).all()).results;
    await push(laptop, sent);
    await push(phone, sent);
    expect((await env.DB.prepare(all).all()).results).toEqual(before);
  });

  it("numbers each version with the change that made it", async () => {
    const t = testApp();
    const { start, laptop, push } = await devices(t);
    await push(laptop, [cell("a", start), cell("b", start, "2027-01-06")]);
    await push(laptop, [cell("ab", start + MIN)]);
    const rows = await env.DB.prepare(`SELECT value, seq FROM history ORDER BY row`).all();
    const cells = await env.DB.prepare(`SELECT value, seq FROM cells ORDER BY row`).all();
    expect(rows.results).toEqual([
      { value: "ab", seq: 3 },
      { value: "b", seq: 2 },
    ]);
    expect(rows.results).toEqual(cells.results);
  });

  it("reads a few rows per cell however big the account is", async () => {
    let read = 0;
    const db = new Proxy(env.DB, {
      get(target, name) {
        if (name === "batch") {
          return async (statements: D1PreparedStatement[]) => {
            const results = await target.batch(statements);
            for (const r of results) read += r.meta.rows_read;
            return results;
          };
        }
        const value = Reflect.get(target, name);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const t = testApp({ DB: db });
    const { start, laptop, user, push } = await devices(t);
    const seed = (table: string) =>
      env.DB.prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
         INSERT INTO ${table} (user, page, row, col, value, at, seq)
         SELECT ?1, 'log', 'old-' || i, 'note', 'note ' || i, ?2, i FROM n`,
      )
        .bind(user.id, start)
        .run();
    await seed("cells");
    await seed("history");
    await env.DB.prepare(`UPDATE users SET seq = 2000 WHERE id = ?`).bind(user.id).run();

    read = 0;
    await push(laptop, [cell("one more", start)], 2000);
    expect(read).toBeLessThanOrEqual(30);

    read = 0;
    const hundred = Array.from({ length: 100 }, (_, i) => cell(`new ${i}`, start, `new-${i}`));
    await push(laptop, hundred, 2001);
    expect(read).toBeLessThanOrEqual(2000);
  });
});

describe("nothing that holds notes", () => {
  async function filled() {
    const t = testApp();
    const { start, laptop, push } = await devices(t);
    await push(laptop, [cell("first", start), cell("second", start + 20 * MIN)]);
    await laptop.json("/layout", { base: 0, layout: starterLayout("en") });
  }

  const refused = (sql: string, message: string) =>
    expect(env.DB.prepare(sql).run()).rejects.toThrow(message);

  it("can be deleted or replaced", async () => {
    await filled();
    await refused(`DELETE FROM history`, "history is never deleted");
    await refused(`DELETE FROM cells`, "cells are never deleted");
    await refused(`DELETE FROM layouts`, "layouts are never deleted");
    const copy = `SELECT id, user, page, row, col, 'x', at FROM history`;
    await refused(
      `INSERT OR REPLACE INTO history (id, user, page, row, col, value, at) ${copy}`,
      "history is never replaced",
    );
    await refused(
      `REPLACE INTO history (id, user, page, row, col, value, at) ${copy}`,
      "history is never replaced",
    );
    await refused(
      `INSERT OR REPLACE INTO layouts (user, version, body, at) SELECT user, version, '{}', at FROM layouts`,
      "a saved layout never changes",
    );
    expect(await versions()).toEqual(["first", "second"]);
  });

  it("can be rewritten, though a version may grow", async () => {
    await filled();
    await refused(`UPDATE history SET value = 'x'`, "a version in the history can only grow");
    await refused(`UPDATE history SET page = 'other'`, "a version in the history can only grow");
    await refused(`UPDATE layouts SET body = '{}'`, "a saved layout never changes");
    await env.DB.prepare(`UPDATE history SET value = value || ' and more'`).run();
    expect(await versions()).toEqual(["first and more", "second and more"]);
  });
});
