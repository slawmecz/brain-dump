import { describe, expect, it } from "vitest";
import { starterLayout } from "../src/core/layout";
import { env } from "cloudflare:workers";
import { count, DAY, signUp, testApp, type TestApp } from "./test-helpers";

const MIN = 60_000;

interface Shown {
  id: number;
  value: string;
  cut?: true;
  at: number;
}

interface Change extends Shown {
  page: string;
  row: string;
  col: string;
  seq: number;
  before: Shown | null;
}

interface Version {
  id: number;
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
  seq: number;
}

const cell = (value: string, at: number, row = "2027-01-05", col = "note") => ({
  page: "log",
  row,
  col,
  value,
  at,
});

async function account(t: TestApp, email = "anna@example.com") {
  const { browser, user } = await signUp(t, email);
  const push = (cells: ReturnType<typeof cell>[]) =>
    browser.json("/sync", {
      app: 1,
      user: user.id,
      cursor: 0,
      layoutVersion: 0,
      cells,
      now: t.clock.now,
    });
  return { browser, push };
}

describe("history read back", () => {
  it("lists the latest changes with the text before each", async () => {
    const t = testApp();
    const { browser, push } = await account(t);
    const start = t.clock.now - 60 * MIN;
    await push([cell("Dentysta 9:00", start)]);
    await push([cell("x", start + 3 * MIN)]);
    await push([cell("Kup mleko", start + 4 * MIN, "2027-01-06")]);

    const { changes, more } = await browser.json<{ changes: Change[]; more: boolean }>("/changes");

    expect(changes.map((c) => [c.row, c.value, c.before?.value ?? null])).toEqual([
      ["2027-01-06", "Kup mleko", null],
      ["2027-01-05", "x", "Dentysta 9:00"],
      ["2027-01-05", "Dentysta 9:00", null],
    ]);
    expect(changes[1].before).toEqual({ id: changes[2].id, value: "Dentysta 9:00", at: start });
    expect(more).toBe(false);
  });

  it("goes back through the changes a page at a time", async () => {
    const t = testApp();
    const { browser, push } = await account(t);
    const days = Array.from({ length: 60 }, (_, i) => `2027-03-${String(i + 1).padStart(2, "0")}`);
    await push(days.map((row, i) => cell(`notatka ${i}`, t.clock.now - 1000, row)));

    const first = await browser.json<{ changes: Change[]; more: boolean }>("/changes");
    const last = first.changes.at(-1)!;
    const second = await browser.json<{ changes: Change[]; more: boolean }>(
      `/changes?before=${last.seq}&id=${last.id}`,
    );

    expect([first.changes.length, first.more, second.changes.length, second.more]).toEqual([
      50,
      true,
      10,
      false,
    ]);
    const rows = [...first.changes, ...second.changes].map((c) => c.row);
    expect(rows).toEqual([...days].reverse());
  });

  it("cuts long texts in lists and gives one version whole", async () => {
    const t = testApp();
    const { browser, push } = await account(t);
    const long = "Lista zakupów: " + "chleb, ".repeat(500);
    await push([cell(long, t.clock.now - 1000)]);

    const [change] = (await browser.json<{ changes: Change[] }>("/changes")).changes;
    const versions = await browser.json<{ versions: Shown[] }>(
      "/versions?page=log&row=2027-01-05&col=note",
    );
    const whole = await browser.json<Version>(`/version/${change.id}`);

    expect([change.value.length, change.cut]).toEqual([2000, true]);
    expect(versions.versions.map((v) => [v.value.length, v.cut])).toEqual([[2000, true]]);
    expect(whole.value).toBe(long);
  });

  it("lists the versions of one cell, newest first", async () => {
    const t = testApp();
    const { browser, push } = await account(t);
    const start = t.clock.now - 60 * MIN;
    await push([cell("Basen", start), cell("Siłownia", start, "2027-01-06")]);
    await push([cell("Rower", start + 20 * MIN)]);
    await push([cell("", start + 40 * MIN)]);

    const { versions } = await browser.json<{ versions: Shown[] }>(
      "/versions?page=log&row=2027-01-05&col=note",
    );

    expect(versions.map((v) => [v.value, v.at])).toEqual([
      ["", start + 40 * MIN],
      ["Rower", start + 20 * MIN],
      ["Basen", start],
    ]);
  });

  it("hands out the whole history in steps, with a limit on the text in one step", async () => {
    const t = testApp();
    const { browser, push } = await account(t);
    const big = (i: number) => cell(`${i}`.padEnd(100_000, "."), t.clock.now - 1000, `r${i}`);
    for (let i = 0; i < 25; i += 5) {
      await push([0, 1, 2, 3, 4].map((j) => big(i + j)));
    }
    await push([cell("Dentysta 9:00", t.clock.now - 500)]);

    const steps: Version[][] = [];
    let after = { seq: 0, id: 0 };
    for (let more = true; more;) {
      const step = await browser.json<{ versions: Version[]; more: boolean }>(
        `/history?after=${after.seq}&id=${after.id}`,
      );
      steps.push(step.versions);
      more = step.more;
      const last = step.versions.at(-1)!;
      after = { seq: last.seq, id: last.id };
    }

    expect(steps.map((s) => s.length)).toEqual([20, 6]);
    const all = steps.flat();
    expect(all.map((v) => v.row)).toEqual([
      ...Array.from({ length: 25 }, (_, i) => `r${i}`),
      "2027-01-05",
    ]);
    expect(all[0].value).toBe(big(0).value);
  });

  it("shows nothing of another account", async () => {
    const t = testApp();
    const anna = await account(t);
    const ben = await account(t, "ben@example.com");
    await anna.push([cell("Dentysta 9:00", t.clock.now - 1000)]);
    const [change] = (await anna.browser.json<{ changes: Change[] }>("/changes")).changes;

    expect((await ben.browser.json<{ changes: Change[] }>("/changes")).changes).toEqual([]);
    expect((await ben.browser.call(`/version/${change.id}`)).status).toBe(404);
    expect(
      (await ben.browser.json<{ versions: Shown[] }>("/versions?page=log&row=2027-01-05&col=note"))
        .versions,
    ).toEqual([]);
    expect((await ben.browser.call("/changes?before=x")).status).toBe(400);
  });

  it("reads rows in proportion to what it hands out, however long the history is", async () => {
    let read = 0;
    const counted = (statement: D1PreparedStatement): D1PreparedStatement =>
      new Proxy(statement, {
        get(target, name) {
          if (name === "bind") return (...values: unknown[]) => counted(target.bind(...values));
          if (name === "all") {
            return async () => {
              const result = await target.all();
              read += result.meta.rows_read;
              return result;
            };
          }
          const value = Reflect.get(target, name);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    const db = new Proxy(env.DB, {
      get(target, name) {
        if (name === "prepare") return (query: string) => counted(target.prepare(query));
        const value = Reflect.get(target, name);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const t = testApp({ DB: db });
    const { browser, user } = await signUp(t);
    // 2,000 cells with two versions each.
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4000)
       INSERT INTO history (user, page, row, col, value, at, seq)
       SELECT ?1, 'log', 'r' || (i % 2000), 'note', 'v' || i, ?2 + i, i FROM n`,
    )
      .bind(user.id, t.clock.now - DAY)
      .run();

    read = 0;
    const { changes } = await browser.json<{ changes: Change[] }>("/changes");
    const feed = read;
    read = 0;
    const step = await browser.json<{ versions: Version[] }>("/history?after=3000&id=0");

    expect([changes.length, changes[0].before?.value]).toEqual([50, "v2000"]);
    expect(step.versions).toHaveLength(500);
    // Measured: 204 and 1,001. Reading the whole history would be over 4,000 each.
    expect(feed).toBeLessThanOrEqual(250);
    expect(read).toBeLessThanOrEqual(1100);
  });

  it("lists the saved layouts and brings an old one back without the assistant", async () => {
    const t = testApp();
    const { browser } = await account(t);
    const first = starterLayout("pl");
    const second = { ...first, fontSize: 28 };
    await browser.json("/layout", { base: 0, layout: first });
    t.clock.now += MIN;
    await browser.json("/layout", { base: 1, layout: second });

    const { layouts, more, older } = await browser.json<{
      layouts: { version: number; at: number; layout: unknown }[];
      more: boolean;
      older: unknown;
    }>("/layouts");
    expect(layouts.map((l) => [l.version, l.layout])).toEqual([
      [2, second],
      [1, first],
    ]);
    expect([more, older]).toEqual([false, null]);

    expect((await browser.call("/layout/restore", { base: 1, version: 1 })).status).toBe(400);
    expect((await browser.call("/layout/restore", { base: 1, version: 0 })).status).toBe(400);
    expect((await browser.call("/layout/restore", { base: 3, version: 1 })).status).toBe(409);
    expect(await browser.json("/layout/restore", { base: 2, version: 1 })).toEqual({ version: 3 });
    const latest = await browser.json<{ layouts: { version: number; layout: unknown }[] }>(
      "/layouts?before=4",
    );
    expect(latest.layouts.map((l) => [l.version, l.layout])).toEqual([
      [3, first],
      [2, second],
      [1, first],
    ]);
    expect(await count("layouts")).toBe(3);

    // A page of ten ends with a version whose changes can only be told from the one before it.
    for (let base = 3; base < 12; base++) {
      await browser.json("/layout", { base, layout: { ...first, fontSize: 16 + base } });
    }
    const page = await browser.json<{
      layouts: { version: number }[];
      more: boolean;
      older: { version: number; layout: unknown } | null;
    }>("/layouts");
    expect(page.layouts.map((l) => l.version)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    expect([page.more, page.older?.version, page.older?.layout]).toEqual([true, 2, second]);
  });
});
