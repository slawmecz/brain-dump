import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { starterLayout } from "../src/core/layout";
import { STORED_LIMIT } from "./allowance";
import { DAY, signUp, testApp, type TestApp } from "./test-helpers";

type Account = Awaited<ReturnType<typeof signUp>>;

const note = (n: number, at: number, value = `note ${n}`) => ({
  page: "log",
  row: `row${n}`,
  col: "note",
  value,
  at,
});

const notes = (from: number, count: number, at: number) =>
  Array.from({ length: count }, (_, i) => note(from + i, at));

function send(account: Account, cells: object[]) {
  return account.browser.call("/sync", {
    app: 1,
    user: account.user.id,
    cursor: 0,
    layoutVersion: 0,
    cells,
  });
}

const saved = (n: number) =>
  env.DB.prepare(`SELECT count(*) AS n FROM cells WHERE row = ?`).bind(`row${n}`).first("n");

const stored = (account: Account) =>
  env.DB.prepare(`SELECT stored FROM users WHERE id = ?`)
    .bind(account.user.id)
    .first<number>("stored");

/** The database, with its next `failures.left` saves failing as D1 does when it is busy. */
function failing(failures: { left: number }): D1Database {
  return new Proxy(env.DB, {
    get(db, key) {
      if (key === "batch") {
        return (statements: D1PreparedStatement[]) => {
          if (failures.left-- > 0) return Promise.reject(new Error("D1_ERROR: busy"));
          return db.batch(statements);
        };
      }
      const value = Reflect.get(db, key);
      return typeof value === "function" ? value.bind(db) : value;
    },
  });
}

async function layoutSaves(t: TestApp, account: Account, used: number) {
  const day = new Date(t.clock.now).toISOString().slice(0, 10);
  await env.DB.prepare(`INSERT INTO saves (user, day, layouts) VALUES (?, ?, ?)`)
    .bind(account.user.id, day, used)
    .run();
}

describe("what one account may save", () => {
  it("saves 3,000 new versions a day, while other accounts go on saving", async () => {
    const t = testApp();
    const anna = await signUp(t);
    const ben = await signUp(t, "ben@example.com");
    const at = t.clock.now;

    expect((await send(anna, notes(0, 2000, at))).status).toBe(200);
    // Sent again, as after a restore: the server has these, so they count for nothing.
    expect((await send(anna, notes(0, 2000, at))).status).toBe(200);
    expect((await send(anna, notes(2000, 1000, at))).status).toBe(200);

    const over = await send(anna, notes(3000, 1, at));
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "allowance" });
    expect(await saved(3000)).toBe(0);
    expect((await send(anna, notes(2999, 1, at))).status).toBe(200);
    expect((await send(ben, notes(0, 1, at))).status).toBe(200);

    t.clock.now += DAY;
    expect((await send(anna, notes(3000, 1, at))).status).toBe(200);
    expect(await saved(3000)).toBe(1);
  });

  it("gives back what a save that failed took of the day's allowance", async () => {
    const failures = { left: 0 };
    const t = testApp({ DB: failing(failures) });
    const anna = await signUp(t);
    const at = t.clock.now;

    failures.left = 6;
    for (let i = 0; i < 6; i++) expect((await send(anna, notes(0, 500, at))).status).toBe(500);
    expect(await saved(0)).toBe(0);
    expect((await send(anna, notes(0, 500, at))).status).toBe(200);
    expect(await saved(499)).toBe(1);
    const used = await env.DB.prepare(`SELECT versions FROM saves`).first<number>("versions");
    expect(used).toBe(500);
  });

  it("saves again once the owner gives a full account more room", async () => {
    const t = testApp();
    const anna = await signUp(t);
    const room = (stored: number, more: number | null) =>
      env.DB.prepare(`UPDATE users SET stored = ?, room = ? WHERE id = ?`)
        .bind(stored, more, anna.user.id)
        .run();

    await room(STORED_LIMIT, null);
    expect((await send(anna, notes(0, 1, t.clock.now))).status).toBe(507);
    await room(STORED_LIMIT, STORED_LIMIT + 1_000_000);
    expect((await send(anna, notes(0, 1, t.clock.now))).status).toBe(200);
    expect(await saved(0)).toBe(1);
    await room(STORED_LIMIT + 1_000_000, STORED_LIMIT + 1_000_000);
    expect((await send(anna, notes(1, 1, t.clock.now))).status).toBe(507);
  });

  it("saves 200 layouts a day, also brought back ones", async () => {
    const t = testApp();
    const anna = await signUp(t);
    await layoutSaves(t, anna, 198);
    const layout = (base: number, size: number) => ({
      base,
      layout: { ...starterLayout("en"), fontSize: size },
    });

    expect(await anna.browser.json("/layout", layout(0, 20))).toMatchObject({ version: 1 });
    expect(await anna.browser.json("/layout", layout(1, 22))).toMatchObject({ version: 2 });
    const over = await anna.browser.call("/layout", layout(2, 24));
    expect(over.status).toBe(429);
    const back = { base: 2, version: 1 };
    expect((await anna.browser.call("/layout/restore", back)).status).toBe(429);

    t.clock.now += DAY;
    expect(await anna.browser.json("/layout/restore", back)).toEqual({ version: 3 });
  });

  it("counts the characters an account keeps", async () => {
    const t = testApp();
    const anna = await signUp(t);
    const ben = await signUp(t, "ben@example.com");
    const at = t.clock.now;

    await send(anna, [note(1, at, "abc")]);
    expect(await stored(anna)).toBe(3);
    // Typed on within ten minutes: the same version grows.
    await send(anna, [note(1, at + 1000, "abcdef")]);
    expect(await stored(anna)).toBe(6);
    await send(anna, [note(1, at + 2000, "x")]);
    expect(await stored(anna)).toBe(7);
    await anna.browser.json("/layout", { base: 0, layout: starterLayout("en") });
    const body = await env.DB.prepare(`SELECT length(body) AS n FROM layouts`).first<number>("n");
    expect(await stored(anna)).toBe(7 + body!);
    expect(await stored(ben)).toBe(0);
  });

  it("counts what accounts kept before the count began", async () => {
    const t = testApp();
    const anna = await signUp(t);
    await send(anna, [note(1, t.clock.now, "abc"), note(2, t.clock.now, "de")]);
    await anna.browser.json("/layout", { base: 0, layout: starterLayout("en") });
    const kept = await stored(anna);
    await env.DB.prepare(`UPDATE users SET stored = 0`).run();

    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0006"))!;
    const count = migration.queries.find(
      (q) => q.includes("UPDATE users SET stored") && !q.includes("TRIGGER"),
    )!;
    await env.DB.prepare(count).run();

    expect(await stored(anna)).toBe(kept);
  });

  it("saves nothing more once an account keeps 100,000,000 characters", async () => {
    const t = testApp();
    const anna = await signUp(t);
    const ben = await signUp(t, "ben@example.com");
    await env.DB.prepare(`UPDATE users SET stored = ? WHERE id = ?`)
      .bind(STORED_LIMIT, anna.user.id)
      .run();

    const full = await send(anna, notes(0, 1, t.clock.now));
    expect(full.status).toBe(507);
    expect(await saved(0)).toBe(0);
    // The device still gets what other devices saved.
    expect((await send(anna, [])).status).toBe(200);
    const layout = { base: 0, layout: starterLayout("en") };
    expect((await anna.browser.call("/layout", layout)).status).toBe(507);
    expect((await send(ben, notes(0, 1, t.clock.now))).status).toBe(200);
  });
});
