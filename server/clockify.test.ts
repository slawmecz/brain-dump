import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { JournalField, Layout } from "../src/core/layout";
import { DAILY_LAYOUTS } from "./allowance";
import { CHECK_EVERY, clock, dayIn, minutesByDay, seal, unseal } from "./clockify";
import { count, SECRET, signUp, testApp } from "./test-helpers";

const KEY = "key-of-anna-1234";
const OTHER_SECRET = btoa("another secret, thirty-two bytes");

const hours: JournalField = { id: "hours", label: "Hours", type: "number", total: "sum" };
const text: JournalField = { id: "text", label: "Note", type: "text" };

function notebook(link: { thesis?: string; side?: string } = {}): Layout {
  const project = (id: string, clockify?: string) => ({
    id,
    kind: "project" as const,
    title: id,
    sections: [
      { id: "journal", title: "Journal", kind: "journal" as const, fields: [hours, text] },
    ],
    ...(clockify && { clockify }),
  });
  return {
    v: 1,
    lang: "en",
    fontSize: 20,
    pages: [
      { id: "desk", kind: "desk", title: "Desk" },
      project("thesis", link.thesis),
      project("side", link.side),
    ],
  };
}

type Entry = { projectId: string | null; start: string; end: string | null; type?: string };

/** Stands in for Clockify: Anna's key works, and her entries are whatever the test puts here. */
function fakeClockify() {
  const fake = {
    entries: [] as Entry[],
    projects: [
      { id: "p2", name: "Side work", archived: false },
      { id: "p1", name: "Thesis", archived: false },
    ],
    status: 200,
    calls: [] as string[],
    get: async (path: string, key: string) => {
      fake.calls.push(path);
      if (key !== KEY) return new Response("{}", { status: 401 });
      if (fake.status !== 200) return new Response("{}", { status: fake.status });
      if (path === "/user") {
        return Response.json({
          id: "u1",
          name: "Anna A",
          email: "anna@example.com",
          activeWorkspace: "w1",
          settings: { timeZone: "Europe/Warsaw" },
        });
      }
      if (path.startsWith("/workspaces/w1/projects?")) return Response.json(fake.projects);
      if (path.startsWith("/workspaces/w1/user/u1/time-entries?")) {
        const query = new URLSearchParams(path.split("?")[1]);
        const size = Number(query.get("page-size"));
        const from = (Number(query.get("page")) - 1) * size;
        // As Clockify does: an end is read in the person's time zone, an hour ahead of UTC.
        const end = query.get("end");
        const before = end ? Date.parse(end) - 3_600_000 : Infinity;
        return Response.json(
          fake.entries
            .filter((e) => Date.parse(e.start) < before)
            .slice(from, from + size)
            .map((e, i) => ({
              id: `e${i}`,
              projectId: e.projectId,
              type: e.type ?? "REGULAR",
              timeInterval: { start: e.start, end: e.end, duration: null },
            })),
        );
      }
      return new Response("{}", { status: 404 });
    },
  };
  return fake;
}

async function setup(layout = notebook({ thesis: "p1" })) {
  const fake = fakeClockify();
  const t = testApp({}, { clockify: fake.get });
  const { browser, user } = await signUp(t);
  await browser.json("/layout", { base: 0, layout });
  const sync = async (cursor = 0) =>
    browser.json<{
      cursor: number;
      cells: { page: string; row: string; col: string; value: string }[];
    }>("/sync", { app: 4, user: user.id, cursor, layoutVersion: 1, cells: [], now: t.clock.now });
  return { t, fake, browser, user, sync };
}

const hoursIn = (cells: { page: string; row: string; col: string; value: string }[]) =>
  Object.fromEntries(
    cells.filter((c) => c.col === "hours").map((c) => [`${c.page} ${c.row}`, c.value]),
  );

describe("hours from Clockify", () => {
  it("reads days in the person's time zone and counts finished work only", () => {
    expect(dayIn("Europe/Warsaw", Date.UTC(2027, 0, 4, 23, 30))).toBe("2027-01-05");
    expect(dayIn("America/New_York", Date.UTC(2027, 0, 5, 3))).toBe("2027-01-04");
    const minutes = minutesByDay(
      [
        {
          projectId: "p1",
          timeInterval: { start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:00:00Z" },
        },
        {
          projectId: "p1",
          timeInterval: { start: "2027-01-05T10:00:00Z", end: "2027-01-05T10:30:20Z" },
        },
        {
          projectId: "p1",
          type: "BREAK",
          timeInterval: { start: "2027-01-05T11:00:00Z", end: "2027-01-05T12:00:00Z" },
        },
        { projectId: "p1", timeInterval: { start: "2027-01-05T13:00:00Z", end: null } },
        {
          projectId: null,
          timeInterval: { start: "2027-01-05T13:00:00Z", end: "2027-01-05T14:00:00Z" },
        },
        // From 23:00 to 1:00 in Warsaw: it all counts on the day it started.
        {
          projectId: "p1",
          timeInterval: { start: "2027-01-05T22:00:00Z", end: "2027-01-06T00:00:00Z" },
        },
        // 23:30 in London is 0:30 the next day in Warsaw.
        {
          projectId: "p1",
          timeInterval: { start: "2027-01-06T23:30:00Z", end: "2027-01-07T00:30:00Z" },
        },
      ],
      "Europe/Warsaw",
    );
    expect([...minutes.get("p1")!]).toEqual([
      ["2027-01-05", 210],
      ["2027-01-07", 60],
    ]);
    expect(clock(90)).toBe("1:30");
    expect(clock(5)).toBe("0:05");
  });

  it("connects with a key that works and never gives the key back", async () => {
    const { fake, browser } = await setup();
    const wrong = await browser.call("/clockify", { key: "not-annas-key" });
    expect(wrong.status).toBe(502);
    expect(await wrong.json()).toEqual({ error: "refused" });
    expect(await browser.json("/clockify")).toEqual({ connected: false });
    expect((await browser.call("/clockify", { key: "two words" })).status).toBe(400);

    expect(await browser.json("/clockify", { key: ` ${KEY} ` })).toEqual({ name: "Anna A" });
    const shown = await browser.call("/clockify");
    const text = await shown.text();
    expect(JSON.parse(text)).toEqual({ connected: true, name: "Anna A", checked: 0, problem: "" });
    expect(text).not.toContain(KEY);
    expect(fake.calls).toEqual(["/user", "/user"]);
  });

  it("lists the workspace's projects by name, asking Clockify again only after a while", async () => {
    const { t, fake, browser } = await setup();
    expect((await browser.call("/clockify/projects")).status).toBe(404);
    await browser.json("/clockify", { key: KEY });
    const list = await browser.json("/clockify/projects");
    expect(list).toEqual({
      projects: [
        { id: "p2", name: "Side work" },
        { id: "p1", name: "Thesis" },
      ],
    });
    await browser.json("/clockify/projects");
    expect(fake.calls.filter((p) => p.includes("/projects"))).toHaveLength(1);
    t.clock.now += 11 * 60_000;
    await browser.json("/clockify/projects");
    expect(fake.calls.filter((p) => p.includes("/projects"))).toHaveLength(2);
  });

  it("writes the hours of linked projects into their journal, and only what changed", async () => {
    const { t, fake, browser, sync } = await setup(notebook({ thesis: "p1" }));
    await browser.json("/clockify", { key: KEY });
    fake.entries = [
      { projectId: "p1", start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:30:00Z" },
      { projectId: "p1", start: "2027-01-04T08:00:00Z", end: "2027-01-04T10:00:00Z" },
      { projectId: "p2", start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:00:00Z" },
      { projectId: "p1", start: "2027-01-05T11:00:00Z", end: null },
    ];
    const first = await sync();
    expect(hoursIn(first.cells)).toEqual({
      "thesis 2027-01-05": "1:30",
      "thesis 2027-01-04": "2:00",
    });
    const path = fake.calls.at(-1)!;
    expect(path).toContain("start=2026-11-30T12:00:00Z");
    expect(path).not.toContain("end=");

    // Within five minutes Clockify is not asked again.
    fake.entries[0].end = "2027-01-05T10:00:00Z";
    t.clock.now += CHECK_EVERY - 1000;
    await sync(first.cursor);
    expect(fake.calls.filter((p) => p.includes("time-entries"))).toHaveLength(1);

    t.clock.now += 1000;
    const second = await sync(first.cursor);
    expect(hoursIn(second.cells)).toEqual({ "thesis 2027-01-05": "2:00" });

    // Nothing changed: nothing is written, so no new version either.
    const versions = await env.DB.prepare(`SELECT count(*) AS n FROM history`).first<number>("n");
    t.clock.now += CHECK_EVERY;
    const third = await sync(second.cursor);
    expect(third.cells).toEqual([]);
    expect(await env.DB.prepare(`SELECT count(*) AS n FROM history`).first<number>("n")).toBe(
      versions,
    );

    // An entry removed in Clockify takes its hours away; History keeps what was there.
    fake.entries.splice(1, 1);
    t.clock.now += CHECK_EVERY;
    const fourth = await sync(third.cursor);
    expect(hoursIn(fourth.cells)).toEqual({ "thesis 2027-01-04": "" });
    const kept = await env.DB.prepare(
      `SELECT value FROM history WHERE page = 'thesis' AND row = '2027-01-04' ORDER BY at`,
    ).all<{ value: string }>();
    expect(kept.results.map((r) => r.value)).toEqual(["2:00", ""]);
  });

  it("reads the work of the last hour too", async () => {
    const { fake, browser, sync } = await setup(notebook({ thesis: "p1" }));
    await browser.json("/clockify", { key: KEY });
    fake.entries = [
      { projectId: "p1", start: "2027-01-05T10:30:00Z", end: "2027-01-05T11:00:00Z" },
      { projectId: "p1", start: "2027-01-05T11:10:00Z", end: "2027-01-05T11:50:00Z" },
    ];
    expect(hoursIn((await sync()).cells)).toEqual({ "thesis 2027-01-05": "1:10" });
  });

  it("leaves projects without a link, hidden ones and the typed hours of other days alone", async () => {
    const layout = notebook({ thesis: "p1", side: "p2" });
    const side = layout.pages[2];
    if (side.kind === "project") side.hidden = true;
    const { t, fake, browser, user, sync } = await setup(layout);
    // A day before the days read keeps what was typed.
    const old = { page: "thesis", row: "2026-11-01", col: "hours", value: "7", at: t.clock.now };
    await browser.json("/sync", {
      app: 4,
      user: user.id,
      cursor: 0,
      layoutVersion: 1,
      cells: [old],
      now: t.clock.now,
    });
    await browser.json("/clockify", { key: KEY });
    fake.entries = [
      { projectId: "p1", start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:00:00Z" },
      { projectId: "p2", start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:00:00Z" },
    ];
    t.clock.now += 1000;
    const reply = await sync();
    expect(hoursIn(reply.cells)).toEqual({ "thesis 2026-11-01": "7", "thesis 2027-01-05": "1:00" });
  });

  it("writes no hours before the first day of a project that starts later", async () => {
    const linked = notebook({ thesis: "p1" });
    const pages = linked.pages.map((p) => (p.id === "thesis" ? { ...p, starts: "2027-01-05" } : p));
    const { fake, browser, sync } = await setup({ ...linked, pages });
    await browser.json("/clockify", { key: KEY });
    fake.entries = [
      { projectId: "p1", start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:30:00Z" },
      { projectId: "p1", start: "2027-01-04T08:00:00Z", end: "2027-01-04T10:00:00Z" },
    ];
    expect(hoursIn((await sync()).cells)).toEqual({ "thesis 2027-01-05": "1:30" });
  });

  it("keeps hours typed by hand on days with nothing in Clockify", async () => {
    const { t, fake, browser, user, sync } = await setup();
    const typed = (row: string, value: string) => ({
      page: "thesis",
      row,
      col: "hours",
      value,
      at: t.clock.now,
    });
    await browser.json("/sync", {
      app: 4,
      user: user.id,
      cursor: 0,
      layoutVersion: 1,
      cells: [typed("2027-01-02", "6"), typed("2027-01-03", "7,5"), typed("2027-01-04", "8")],
      now: t.clock.now,
    });
    await browser.json("/clockify", { key: KEY });
    fake.entries = [
      { projectId: "p1", start: "2027-01-04T08:00:00Z", end: "2027-01-04T09:00:00Z" },
    ];
    t.clock.now += 1000;
    expect(hoursIn((await sync()).cells)).toEqual({
      "thesis 2027-01-02": "6",
      "thesis 2027-01-03": "7,5",
      "thesis 2027-01-04": "1:00",
    });
    const kept = await env.DB.prepare(
      `SELECT value FROM history WHERE page = 'thesis' AND row = '2027-01-04' ORDER BY at`,
    ).all<{ value: string }>();
    expect(kept.results.map((r) => r.value)).toEqual(["8", "1:00"]);
  });

  it("reads no hours into a column of text, even one called hours", async () => {
    const layout = notebook({ thesis: "p1" });
    const thesis = layout.pages[1];
    if (thesis.kind === "project")
      thesis.sections[0].fields = [{ id: "hours", label: "Hours", type: "text" }, text];
    const { t, fake, browser, user, sync } = await setup(layout);
    const note = "3 h on chapter two, 2 h on figures";
    await browser.json("/sync", {
      app: 4,
      user: user.id,
      cursor: 0,
      layoutVersion: 1,
      cells: [{ page: "thesis", row: "2027-01-04", col: "hours", value: note, at: t.clock.now }],
      now: t.clock.now,
    });
    await browser.json("/clockify", { key: KEY });
    fake.entries = [
      { projectId: "p1", start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:00:00Z" },
    ];
    t.clock.now += 1000;
    expect(hoursIn((await sync()).cells)).toEqual({ "thesis 2027-01-04": note });
    expect(fake.calls.filter((p) => p.includes("time-entries"))).toEqual([]);
  });

  it("asks Clockify about no more keys a day than the day's changes of the layout", async () => {
    const { t, fake, browser, user } = await setup();
    const day = new Date(t.clock.now).toISOString().slice(0, 10);
    await env.DB.prepare(
      `INSERT INTO saves (user, day, layouts) VALUES (?, ?, ?)
       ON CONFLICT (user, day) DO UPDATE SET layouts = excluded.layouts`,
    )
      .bind(user.id, day, DAILY_LAYOUTS)
      .run();
    const res = await browser.call("/clockify", { key: KEY });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "tries" });
    expect(fake.calls).toEqual([]);
  });

  it("writes no hours when Clockify has more entries than it reads", async () => {
    const { fake, browser, sync } = await setup();
    await browser.json("/clockify", { key: KEY });
    const minute = { projectId: "p1", start: "2027-01-05T08:00:00Z", end: "2027-01-05T08:01:00Z" };
    fake.entries = Array.from({ length: 2000 }, () => minute);
    expect(hoursIn((await sync()).cells)).toEqual({});
    expect(await browser.json("/clockify")).toMatchObject({ problem: "many" });
  });

  it("keeps syncing when Clockify fails, and says what went wrong", async () => {
    const { t, fake, browser, sync } = await setup();
    await browser.json("/clockify", { key: KEY });
    fake.status = 429;
    const reply = await sync();
    expect(reply.cells).toEqual([]);
    expect(await browser.json("/clockify")).toMatchObject({
      problem: "busy",
      checked: t.clock.now,
    });
    fake.status = 500;
    t.clock.now += CHECK_EVERY;
    await sync();
    expect(await browser.json("/clockify")).toMatchObject({ problem: "failed" });
    fake.status = 200;
    fake.entries = [
      { projectId: "p1", start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:00:00Z" },
    ];
    t.clock.now += CHECK_EVERY;
    expect(hoursIn((await sync()).cells)).toEqual({ "thesis 2027-01-05": "1:00" });
    expect(await browser.json("/clockify")).toMatchObject({ problem: "" });
  });

  it("stops reading once disconnected, and the hours stay", async () => {
    const { t, fake, browser, sync } = await setup();
    await browser.json("/clockify", { key: KEY });
    fake.entries = [
      { projectId: "p1", start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:00:00Z" },
    ];
    await sync();
    await browser.json("/clockify/off", {});
    expect(await browser.json("/clockify")).toEqual({ connected: false });
    const calls = fake.calls.length;
    t.clock.now += CHECK_EVERY;
    expect(hoursIn((await sync()).cells)).toEqual({ "thesis 2027-01-05": "1:00" });
    expect(fake.calls.length).toBe(calls);
    const key = await env.DB.prepare(`SELECT count(*) AS n FROM clockify`).first<number>("n");
    expect(key).toBe(0);
  });

  it("reads one account's hours into that account only", async () => {
    const { t, fake, browser, sync } = await setup();
    await browser.json("/clockify", { key: KEY });
    const ben = await signUp(t, "ben@example.com");
    await ben.browser.json("/layout", { base: 0, layout: notebook({ thesis: "p1" }) });
    fake.entries = [
      { projectId: "p1", start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:00:00Z" },
    ];
    const bens = await ben.browser.json("/sync", {
      app: 4,
      user: ben.user.id,
      cursor: 0,
      layoutVersion: 1,
      cells: [],
      now: t.clock.now,
    });
    expect(bens.cells).toEqual([]);
    expect(fake.calls.some((p) => p.includes("time-entries"))).toBe(false);
    expect(hoursIn((await sync()).cells)).toEqual({ "thesis 2027-01-05": "1:00" });
  });

  it("asks an app too old for a project with hours from Clockify to update", async () => {
    const { browser, user } = await setup();
    const res = await browser.call("/sync", {
      app: 3,
      user: user.id,
      cursor: 0,
      layoutVersion: 0,
      cells: [],
    });
    expect(res.status).toBe(426);
  });
});

const kept = () => env.DB.prepare(`SELECT key FROM clockify`).first<string>("key");

/** The key as the table held it before keys were sealed. */
const keepAsTyped = () => env.DB.prepare(`UPDATE clockify SET key = ?`).bind(KEY).run();

const anHour = { projectId: "p1", start: "2027-01-05T08:00:00Z", end: "2027-01-05T09:00:00Z" };

describe("a Clockify key in the database", () => {
  it("is sealed with a new IV each time, and opens only with the secret that sealed it", async () => {
    const one = (await seal(KEY, SECRET))!;
    const two = (await seal(KEY, SECRET))!;
    for (const sealed of [one, two]) {
      expect(sealed).toMatch(/^v1\.[\w-]{16}\.[\w-]+$/);
      expect(sealed).not.toContain(KEY);
      expect(await unseal(sealed, SECRET)).toBe(KEY);
    }
    expect(one.split(".")[1]).not.toBe(two.split(".")[1]);
    expect(one.split(".")[2]).not.toBe(two.split(".")[2]);

    expect(await unseal(one, OTHER_SECRET)).toBeNull();
    expect(await unseal(one, undefined)).toBeNull();
    const [version, iv, text] = one.split(".");
    const damaged = (text[0] === "A" ? "B" : "A") + text.slice(1);
    expect(await unseal(`${version}.${iv}.${damaged}`, SECRET)).toBeNull();
    expect(await unseal(`${version}.${iv}`, SECRET)).toBeNull();
    expect(await unseal(KEY, SECRET)).toBeNull();
  });

  it("is not sealed with a secret that is missing or not 32 bytes, which the log says", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const secret of [undefined, ""]) expect(await seal(KEY, secret)).toBeNull();
    expect(log).not.toHaveBeenCalled();
    // The last as `openssl rand -hex 32` makes it.
    const wrong = [btoa("too short"), "not base64", "ab".repeat(32)];
    for (const secret of wrong) expect(await seal(KEY, secret)).toBeNull();
    expect(log.mock.calls).toEqual(
      wrong.map(() => ["CLOCKIFY_SECRET can't be read: it takes 32 bytes in base64"]),
    );
    log.mockRestore();
  });

  it("is kept sealed when connected, never as typed", async () => {
    const { browser } = await setup();
    await browser.json("/clockify", { key: KEY });
    const first = (await kept())!;
    expect(first).toMatch(/^v1\./);
    expect(first).not.toContain(KEY);
    expect(await unseal(first, SECRET)).toBe(KEY);
    await browser.json("/clockify", { key: KEY });
    expect(await kept()).not.toBe(first);
  });

  it("still reads the hours when it was kept as typed, and is sealed from then on", async () => {
    const { t, fake, browser, sync } = await setup();
    await browser.json("/clockify", { key: KEY });
    await keepAsTyped();
    fake.entries = [{ ...anHour }];
    const first = await sync();
    expect(hoursIn(first.cells)).toEqual({ "thesis 2027-01-05": "1:00" });
    const sealed = (await kept())!;
    expect(sealed).toMatch(/^v1\./);
    expect(await unseal(sealed, SECRET)).toBe(KEY);

    fake.entries[0].end = "2027-01-05T10:00:00Z";
    t.clock.now += CHECK_EVERY;
    expect(hoursIn((await sync(first.cursor)).cells)).toEqual({ "thesis 2027-01-05": "2:00" });
    expect(await kept()).toBe(sealed);
  });

  it("is sealed when the projects are listed with it as typed", async () => {
    const { browser } = await setup();
    await browser.json("/clockify", { key: KEY });
    await keepAsTyped();
    expect((await browser.json("/clockify/projects")).projects).toHaveLength(2);
    const sealed = (await kept())!;
    expect(sealed).toMatch(/^v1\./);
    expect(await unseal(sealed, SECRET)).toBe(KEY);
  });

  it("goes on working as typed while the server has no secret", async () => {
    const { t, fake, browser, sync } = await setup();
    await browser.json("/clockify", { key: KEY });
    await keepAsTyped();
    t.bindings.CLOCKIFY_SECRET = undefined;
    fake.entries = [{ ...anHour }];
    expect(hoursIn((await sync()).cells)).toEqual({ "thesis 2027-01-05": "1:00" });
    expect((await browser.json("/clockify/projects")).projects).toHaveLength(2);
    expect(await kept()).toBe(KEY);
  });

  it("has to be given again when the secret no longer opens it, and nothing else changes", async () => {
    const { t, fake, browser, sync } = await setup();
    await browser.json("/clockify", { key: KEY });
    fake.entries = [{ ...anHour }];
    const first = await sync();
    expect(hoursIn(first.cells)).toEqual({ "thesis 2027-01-05": "1:00" });
    const sealed = await kept();
    const versions = await count("history");
    const asked = fake.calls.length;

    t.bindings.CLOCKIFY_SECRET = OTHER_SECRET;
    fake.entries = [];
    t.clock.now += CHECK_EVERY;
    expect((await sync(first.cursor)).cells).toEqual([]);
    expect(await browser.json("/clockify")).toEqual({
      connected: true,
      name: "Anna A",
      checked: t.clock.now,
      problem: "refused",
    });
    const list = await browser.call("/clockify/projects");
    expect(list.status).toBe(502);
    expect(await list.json()).toEqual({ error: "refused" });
    expect(fake.calls.length).toBe(asked);
    expect(await kept()).toBe(sealed);
    expect(await count("history")).toBe(versions);
    expect(hoursIn((await sync()).cells)).toEqual({ "thesis 2027-01-05": "1:00" });

    await browser.json("/clockify/off", {});
    await browser.json("/clockify", { key: KEY });
    expect(await unseal((await kept())!, OTHER_SECRET)).toBe(KEY);
    expect(await browser.json("/clockify")).toMatchObject({ connected: true, problem: "" });
  });

  it("is not taken while the server has no secret to seal it with", async () => {
    const { t, fake, browser, user } = await setup();
    const tries = () =>
      env.DB.prepare(`SELECT layouts FROM saves WHERE user = ?`).bind(user.id).first("layouts");
    const before = await tries();
    for (const secret of [undefined, "", btoa("too short")]) {
      t.bindings.CLOCKIFY_SECRET = secret;
      const res = await browser.call("/clockify", { key: KEY });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "unavailable" });
    }
    expect(await count("clockify")).toBe(0);
    expect(await browser.json("/clockify")).toEqual({ connected: false });
    expect(fake.calls).toEqual([]);
    expect(await tries()).toBe(before);
  });
});
