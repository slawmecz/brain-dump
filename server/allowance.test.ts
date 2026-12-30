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

  it("counts bytes, so a Polish letter takes two", async () => {
    const t = testApp();
    const anna = await signUp(t);
    const ben = await signUp(t, "ben@example.com");
    const carl = await signUp(t, "carl@example.com");

    await send(anna, [note(1, t.clock.now, "żółw")]);
    await send(ben, [note(1, t.clock.now, "abcdefg")]);
    await send(carl, [note(1, t.clock.now, "abcd")]);
    expect(await stored(anna)).toBe(await stored(ben));
    expect(await stored(anna)).toBeGreaterThan((await stored(carl))!);
  });

  it("counts at least the room the notes take in the database", async () => {
    const t = testApp();
    const anna = await signUp(t);
    const size = async () => (await env.DB.prepare(`SELECT 1`).run()).meta.size_after;
    const text = (bytes: number) => "dziś ćwiczenia: plecy i biceps, 5 km. ".repeat(bytes / 40);
    const before = await size();
    let at = t.clock.now;

    await send(anna, notes(0, 30, at));
    // Corrected in the middle each time: every version a new copy, one to a page.
    const long = text(2100);
    for (let i = 0; i < 60; i++) {
      await send(anna, [note(100, (at += 1000), long.slice(0, 1000) + i + long.slice(1000))]);
    }
    // Texts a little longer than an index page keeps in place.
    await send(
      anna,
      notes(200, 40, at).map((cell) => ({ ...cell, value: text(1100) })),
    );
    // Texts that leave their page only for what a cell keeps beside them (migration 0014).
    await send(
      anna,
      notes(400, 100, at).map((cell) => ({ ...cell, value: text(960) })),
    );
    await send(anna, [note(300, at, text(30_000))]);
    await send(anna, [note(300, (at += 1000), "Wklejone: " + text(30_000))]);
    await anna.browser.json("/layout", { base: 0, layout: starterLayout("en") });

    expect(await stored(anna)).toBeGreaterThanOrEqual((await size()) - before);
  });

  it("counts what accounts kept before the count was in bytes, and their room", async () => {
    const t = testApp();
    const anna = await signUp(t);
    const ben = await signUp(t, "ben@example.com");
    const at = t.clock.now;
    await send(anna, [note(1, at, "abc"), note(2, at, "żółw".repeat(300))]);
    await send(anna, [note(1, at + 1000, "abcdef")]);
    await send(anna, [note(2, at + 2000, "x")]);
    await send(anna, [note(3, at, "ą".repeat(3000))]);
    await send(ben, [note(1, at, "b".repeat(1000))]);
    await anna.browser.json("/layout", { base: 0, layout: starterLayout("en") });
    const kept = [await stored(anna), await stored(ben)];
    // A room the owner gave in characters, as rooms were given before.
    await env.DB.prepare(`UPDATE users SET stored = 0, room = 200000000`).run();

    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0012"))!;
    const counts = migration.queries.filter(
      (q) => /UPDATE users SET (stored|room)/.test(q) && !q.includes("TRIGGER"),
    );
    for (const count of counts) await env.DB.prepare(count).run();

    expect([await stored(anna), await stored(ben)]).toEqual(kept);
    const room = await env.DB.prepare(`SELECT room FROM users WHERE id = ?`)
      .bind(ben.user.id)
      .first<number>("room");
    expect(room).toBe(300_000_000);
  });

  it("saves nothing more once an account keeps 150 MB", async () => {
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
