import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { AFTER_PUT_BACK } from "../scripts/epoch";
import type { JournalField, Layout, Section } from "../src/core/layout";
import { writeNotes } from "./notes";
import { DAILY_LOADS, LIVE_LINKS, type Link } from "./share";
import { Browser, DAY, signIn, SITE, signUp, testApp, type TestApp } from "./test-helpers";
import { newToken, sha256 } from "./tokens";

const hours: JournalField = {
  id: "hours",
  label: "Hours",
  type: "number",
  unit: "h",
  total: "sum",
};
const text: JournalField = { id: "text", label: "Note", type: "text" };
const journal: Section = {
  id: "journal",
  title: "Journal",
  kind: "journal",
  fields: [hours, text],
};

/** Words that may stand only where a link must not reach. */
const MARKS = ["MARK-TODO", "MARK-P2", "MARK-HIDDEN", "MARK-OLD", "MARK-OTHER", "MARK-LABEL"];

function notebook(thesis: { hidden?: true } = {}): Layout {
  return {
    v: 1,
    lang: "en",
    fontSize: 20,
    pages: [
      { id: "desk", kind: "desk", title: "MARK-TODO tab" },
      {
        id: "thesis",
        kind: "project",
        title: "Thesis",
        ...thesis,
        sections: [
          journal,
          { id: "found", title: "Findings", kind: "notes" },
          { id: "private", title: "MARK-HIDDEN section", kind: "notes", hidden: true },
        ],
      },
      {
        id: "second",
        kind: "project",
        title: "MARK-P2 project",
        sections: [{ id: "ideas", title: "MARK-P2 section", kind: "notes" }],
      },
    ],
  };
}

/**
 * Anna's notebook with a mark in each place a link to her thesis must not show, and Bob's,
 * whose project has the same page id.
 */
async function setup() {
  const t = testApp();
  const now = t.clock.now;
  const before = (hoursAgo: number) => now - hoursAgo * 3_600_000;
  const account = async (email: string, cells: object[][]) => {
    const { browser, user } = await signUp(t, email);
    await browser.json("/layout", { base: 0, layout: notebook() });
    for (const sent of cells) {
      const sync = { app: 3, user: user.id, cursor: 0, layoutVersion: 1, cells: sent, now };
      await browser.json("/sync", sync);
    }
    return { browser, user };
  };
  const { browser: anna, user } = await account("anna@example.com", [
    [
      { page: "desk", row: "t1", col: "task", value: "MARK-TODO buy milk", at: before(5) },
      { page: "thesis", row: "2027-01-05", col: "hours", value: "3", at: before(4) },
      { page: "thesis", row: "2027-01-05", col: "text", value: "MARK-P1 day", at: before(4) },
      { page: "thesis", row: "found/e1", col: "title", value: "MARK-OLD draft", at: before(3) },
      { page: "thesis", row: "private/e2", col: "text", value: "MARK-HIDDEN note", at: before(3) },
      { page: "second", row: "ideas/e3", col: "title", value: "MARK-P2 idea", at: before(3) },
    ],
    // The entry typed again later: its first text is now only in the history.
    [{ page: "thesis", row: "found/e1", col: "title", value: "MARK-P1 finding", at: before(1) }],
  ]);
  const { browser: bob } = await account("bob@example.com", [
    [{ page: "thesis", row: "found/e1", col: "title", value: "MARK-OTHER", at: before(1) }],
  ]);
  // Each mark is in the database, so a test that doesn't find it in an answer means something.
  const stored = await everything();
  for (const mark of MARKS.filter((m) => m !== "MARK-LABEL")) expect(stored).toContain(mark);
  const link = (page = "thesis", label = "MARK-LABEL supervisor") =>
    anna.json<{ key: string; link: Link }>("/share-links", { page, label });
  return { t, anna, bob, user, link };
}

/** What the reader's page gets for a key: the status, every header and the body. */
async function open(t: TestApp, key?: string, cookie?: string) {
  const res = await t.app.request(
    `${SITE}/api/share`,
    { headers: { ...(key !== undefined && { "share-key": key }), ...(cookie && { cookie }) } },
    t.bindings,
  );
  const headers = [...res.headers].map(([name, value]) => `${name}: ${value}`).join("\n");
  return { status: res.status, headers, body: await res.text() };
}

type Answer = Awaited<ReturnType<typeof open>>;

const marksIn = (answer: Answer) => {
  const all = `${answer.headers}\n${answer.body}`;
  return MARKS.filter((mark) => all.includes(mark));
};

/** Every row of every table, as text. */
async function everything(): Promise<string> {
  const { results } = await env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`,
  ).all<{ name: string }>();
  const tables = results.map((r) => r.name).filter((name) => !/^(_cf_|sqlite_)/.test(name));
  const rows = [];
  for (const name of tables)
    rows.push(name, (await env.DB.prepare(`SELECT * FROM ${name}`).all()).results);
  return JSON.stringify(rows);
}

const listed = (browser: Browser) =>
  browser.json<{ links: Link[] }>("/share-links").then((answer) => answer.links);

describe("share links", () => {
  it("show one project of one account, as it is now, and nothing else (T1)", async () => {
    const { t, link } = await setup();
    const { key } = await link();
    const answer = await open(t, key);
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({
      lang: "en",
      numbers: "en",
      title: "Thesis",
      sections: [journal, { id: "found", title: "Findings", kind: "notes" }],
      cells: [
        { row: "2027-01-05", col: "hours", value: "3" },
        { row: "2027-01-05", col: "text", value: "MARK-P1 day" },
        { row: "found/e1", col: "title", value: "MARK-P1 finding" },
      ],
    });
    expect(marksIn(answer)).toEqual([]);
    for (const word of ["anna", "bob", "example.com"]) expect(answer.body).not.toContain(word);
    expect(answer.headers).toContain("cache-control: no-store");
    expect(answer.headers).toContain("x-robots-tag: noindex");
  });

  it("have a key of 22 characters, and still open with one of 43 made before", async () => {
    const { t, user, link } = await setup();
    const { key } = await link();
    expect(key).toMatch(/^[\w-]{22}$/);
    const older = newToken(32);
    await env.DB.prepare(
      `INSERT INTO share_links (hash, user, page, label, made) VALUES (?, ?, 'thesis', 'old', ?)`,
    )
      .bind(await sha256(older), user.id, t.clock.now)
      .run();
    expect((await open(t, older)).status).toBe(200);
    expect((await open(t, older.slice(0, 30))).status).toBe(404);
  });

  it("answer a link switched off exactly as a key never made, and keep it off (T2)", async () => {
    const { t, anna, bob, user, link } = await setup();
    const { key, link: made } = await link();
    expect(made.id).toBe(await sha256(key));
    expect((await open(t, key)).status).toBe(200);
    // Another account can't switch it off.
    expect((await bob.call("/share-links/off", { id: made.id })).status).toBe(404);
    expect((await open(t, key)).status).toBe(200);

    t.clock.now += 60_000;
    expect(await anna.json("/share-links/off", { id: made.id })).toEqual({ ok: true });
    const off = await open(t, key);
    expect(off).toEqual(await open(t, newToken(32)));
    expect(off.status).toBe(404);
    expect((await anna.call("/share-links/off", { id: made.id })).status).toBe(404);
    expect(await listed(anna)).toMatchObject([{ id: made.id, revoked: t.clock.now }]);

    for (const statement of [
      `UPDATE share_links SET revoked = NULL`,
      `UPDATE share_links SET page = 'second'`,
      `UPDATE share_links SET user = ${user.id + 1}`,
      `UPDATE share_links SET hash = 'x'`,
      `DELETE FROM share_links`,
      `INSERT OR REPLACE INTO share_links (hash, user, page, label, made)
       VALUES ('${made.id}', ${user.id}, 'thesis', 'again', 1)`,
    ]) {
      await expect(env.DB.prepare(statement).run(), statement).rejects.toThrow();
    }
    expect((await open(t, key)).status).toBe(404);
    // The server keeps the key's SHA-256 only.
    const stored = await everything();
    expect(stored).toContain(made.id);
    expect(stored).not.toContain(key);
  });

  it("show a project only while it is shown, and never the desk (T3)", async () => {
    const { t, anna, user, link } = await setup();
    const { key } = await link();
    const unknown = await open(t, newToken(32));

    await anna.json("/layout", { base: 1, layout: notebook({ hidden: true }) });
    expect(await open(t, key)).toEqual(unknown);
    for (const page of ["thesis", "desk", "nothing", ""]) {
      const refused = await anna.call("/share-links", { page, label: "Supervisor" });
      expect([page, refused.status]).toEqual([page, 400]);
    }
    await anna.json("/layout", { base: 2, layout: notebook() });
    expect((await open(t, key)).status).toBe(200);

    // A link to the desk, as only a mistake in SQL could make one.
    const forged = newToken(32);
    await env.DB.prepare(
      `INSERT INTO share_links (hash, user, page, label, made) VALUES (?, ?, 'desk', 'x', ?)`,
    )
      .bind(await sha256(forged), user.id, t.clock.now)
      .run();
    expect(await open(t, forged)).toEqual(unknown);
  });

  it("show what the assistant wrote in the project, and none of the to-dos it wrote", async () => {
    const { t, user, link } = await setup();
    const { key } = await link();
    const write = (tab: string, row: string, column: string, value: string) =>
      writeNotes(
        env.DB,
        user.id,
        notebook(),
        [{ tab, row, column, value }],
        false,
        t.clock.now,
        "2027-01-05",
      );
    expect(await write("thesis", "2027-01-06", "text", "MARK-P1 written")).toHaveProperty(
      "written",
    );
    expect(await write("desk", "new1", "task", "MARK-TODO written")).toHaveProperty("written");
    expect(await write("desk", "MARK-TODO buy milk", "done", "2027-01-05")).toHaveProperty(
      "written",
    );
    // A to-do has no place in a project, where a link would show it.
    expect(await write("thesis", "new1", "task", "MARK-TODO in the thesis")).toHaveProperty(
      "error",
    );
    expect(await write("thesis", "found/new1", "task", "MARK-TODO found")).toHaveProperty("error");

    const answer = await open(t, key);
    expect(answer.body).toContain("MARK-P1 written");
    expect(marksIn(answer)).toEqual([]);
    expect(await everything()).toContain("MARK-TODO written");
  });

  it("open no other route with a key, and nothing with a session alone (T4)", async () => {
    const { t, anna, bob, link } = await setup();
    const { key } = await link();
    const routes = new Set(
      t.app.routes
        .filter((route) => route.method !== "ALL")
        .map((route) => `${route.method} ${route.path.replace(/^\/api/, "")}`),
    );
    const checked = [...routes].filter((route) => !/ \/(share|login|logout)$/.test(route));
    expect(checked.length).toBeGreaterThanOrEqual(14);
    const ways: Record<string, string>[] = [
      { "share-key": key },
      { authorization: `Bearer ${key}` },
      { cookie: `__Host-session=${key}` },
    ];
    for (const route of checked) {
      const [method, path] = route.split(" ");
      for (const headers of ways) {
        const res = await t.app.request(
          `${SITE}/api${path.replace(":id", "1")}`,
          {
            method,
            headers: { origin: SITE, "content-type": "application/json", ...headers },
            body: method === "POST" ? "{}" : undefined,
          },
          t.bindings,
        );
        expect([route, res.status]).toEqual([route, 401]);
      }
    }
    for (const browser of [anna, bob]) {
      const answer = await open(t, undefined, browser.cookie);
      expect(answer.status).toBe(404);
      expect(answer.body).not.toContain("MARK");
    }
  });

  it("count the loads of all of an account's links together", async () => {
    const { t, link } = await setup();
    const first = await link();
    const second = await link("second", "MARK-LABEL other");
    await env.DB.prepare(`UPDATE share_links SET day = ?, loads = ? WHERE hash = ?`)
      .bind("2027-01-05", DAILY_LOADS, first.link.id)
      .run();
    expect((await open(t, second.key)).status).toBe(429);
    t.clock.now += DAY;
    expect((await open(t, second.key)).status).toBe(200);
  });

  it("count a link's loads in a day, and a wrong key writes nothing (T6)", async () => {
    const { t, anna, link } = await setup();
    const { key, link: made } = await link();
    const counter = () =>
      env.DB.prepare(`SELECT day, loads FROM share_links WHERE hash = ?`).bind(made.id).first();

    expect(made.opened).toBe("");
    expect((await open(t, key)).status).toBe(200);
    expect(await counter()).toEqual({ day: "2027-01-05", loads: 1 });
    // As if the page had been opened all day.
    await env.DB.prepare(`UPDATE share_links SET loads = ?`)
      .bind(DAILY_LOADS - 1)
      .run();
    expect((await open(t, key)).status).toBe(200);
    const busy = await open(t, key);
    expect(busy.status).toBe(429);
    expect(JSON.parse(busy.body)).toEqual({ error: "busy" });
    expect(marksIn(busy)).toEqual([]);
    expect(await counter()).toEqual({ day: "2027-01-05", loads: DAILY_LOADS });
    t.clock.now += DAY;
    expect((await open(t, key)).status).toBe(200);
    expect(await counter()).toEqual({ day: "2027-01-06", loads: 1 });
    // The owner sees when it was last opened.
    expect(await listed(anna)).toMatchObject([{ id: made.id, opened: "2027-01-06" }]);

    const stored = await everything();
    for (let i = 0; i < 100; i++) expect((await open(t, newToken(32))).status).toBe(404);
    expect(await everything()).toBe(stored);
  });

  it("are at most ten live at a time, listed newest first without their keys", async () => {
    const { t, anna, link } = await setup();
    const keys: string[] = [];
    for (let i = 0; i < LIVE_LINKS; i++) {
      t.clock.now += 1000;
      keys.push((await link("thesis", `Reader ${i}`)).key);
    }
    const tooMany = await anna.call("/share-links", { page: "thesis", label: "One more" });
    expect(tooMany.status).toBe(429);
    expect(await tooMany.json()).toEqual({ error: "too many" });

    const links = await listed(anna);
    expect(links.map((l) => l.label)).toEqual(keys.map((_, i) => `Reader ${9 - i}`));
    expect(links[0]).toEqual({
      id: await sha256(keys[9]),
      page: "thesis",
      label: "Reader 9",
      made: t.clock.now,
      revoked: null,
      opened: "",
    });
    const listedText = JSON.stringify(links);
    for (const key of keys) expect(listedText).not.toContain(key);
    await anna.json("/share-links/off", { id: links[0].id });
    expect((await link("thesis", "One more")).link).toMatchObject({ label: "One more" });

    for (const label of ["", "   ", "x".repeat(61)]) {
      expect((await anna.call("/share-links", { page: "thesis", label })).status).toBe(400);
    }
  });

  it("are all switched off when the database is put back (T9)", async () => {
    const { t, anna, link } = await setup();
    const first = await link();
    t.clock.now += 1000;
    const second = await link("thesis", "Second reader");
    t.clock.now += 60_000;
    await anna.json("/share-links/off", { id: first.link.id });
    const epoch = () => env.DB.prepare(`SELECT value FROM meta WHERE key = 'epoch'`).first();
    const before = await epoch();

    for (const statement of AFTER_PUT_BACK) await env.DB.prepare(statement).run();
    expect(await epoch()).not.toEqual(before);
    expect((await open(t, second.key)).status).toBe(404);
    // Everyone signs in again after it.
    expect((await anna.call("/share-links")).status).toBe(401);
    const [newer, older] = await listed(await signIn(t));
    expect(older).toMatchObject({ id: first.link.id, revoked: t.clock.now });
    expect(newer.id).toBe(second.link.id);
    expect(newer.revoked).toBeGreaterThan(Date.UTC(2026, 0, 1));
  });
});
