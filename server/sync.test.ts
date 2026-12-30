import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { starterLayout } from "../src/core/layout";
import {
  builtInTemplates,
  paperLayout,
  paperRows,
  projectsLayout,
  starterCells,
} from "../src/core/starters";
import { keepBoth, saveLayout } from "./layouts";
import { signIn, signUp, testApp, type TestApp } from "./test-helpers";

interface Reply {
  cursor: number;
  cells: { page: string; row: string; col: string; value: string; at: number; seq: number }[];
  more: boolean;
  epoch: string;
  restart?: true;
  refused?: { page: string; row: string; col: string; at: number; reason: string }[];
  layout?: { version: number; data: unknown };
  layoutAhead?: true;
}

const cell = (value: string, at: number, row = "2027-01-05") => ({
  page: "log",
  row,
  col: "note",
  value,
  at,
});

async function twoDevices(t: TestApp) {
  const { browser: laptop, user } = await signUp(t);
  const phone = await signIn(t);
  const sync = (device: typeof laptop, body: object) =>
    device.json<Reply>("/sync", {
      app: 1,
      user: user.id,
      cursor: 0,
      layoutVersion: 0,
      cells: [],
      ...body,
    });
  return { laptop, phone, user, sync };
}

describe("sync", () => {
  it("brings edits from one device to another", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    await sync(laptop, { cells: [cell("dentist at 9", now - 5000)], now });
    const reply = await sync(phone, {});
    expect(reply.cells).toMatchObject([cell("dentist at 9", now - 5000)]);
    expect(reply.more).toBe(false);
    expect((await sync(phone, { cursor: reply.cursor })).cells).toEqual([]);
  });

  it("keeps the later of two edits and hands it to the device that lost", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    await sync(laptop, { cells: [cell("later", now - 1000)], now });
    const reply = await sync(phone, { cells: [cell("earlier", now - 9000)], now });
    expect(reply.cells).toMatchObject([cell("later", now - 1000)]);
    const stored = await env.DB.prepare(`SELECT value FROM cells`).first<string>("value");
    expect(stored).toBe("later");
  });

  it("names each cell's change number, also of one that won over a device's", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    const first = await sync(laptop, { cells: [cell("x", now - 3000)], now });
    const second = await sync(laptop, {
      cells: [cell("later", now - 1000)],
      cursor: first.cursor,
      now,
    });
    const [kept] = second.cells;
    expect(kept.seq).toBeGreaterThan(first.cells[0].seq);
    const lost = await sync(phone, {
      cells: [cell("earlier", now - 9000)],
      cursor: second.cursor,
      now,
    });
    expect(lost.cells).toEqual([{ ...cell("later", now - 1000), seq: kept.seq }]);
  });

  it("clears a cell with an empty value", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    await sync(laptop, { cells: [cell("x", now - 2000)], now });
    await sync(laptop, { cells: [cell("", now - 1000)], now });
    expect((await sync(phone, {})).cells).toMatchObject([cell("", now - 1000)]);
  });

  it("corrects the time of a device whose clock is behind", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const deviceNow = t.clock.now - 60_000;
    await sync(laptop, { cells: [cell("x", deviceNow - 500)], now: deviceNow });
    const at = await env.DB.prepare(`SELECT at FROM cells`).first<number>("at");
    expect(at).toBe(t.clock.now - 500);
  });

  it("keeps the server's own time on a value sent again after a restore", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    // This device's clock is a minute behind, but the value's time came from the server.
    const deviceNow = t.clock.now - 60_000;
    const sent = { ...cell("x", t.clock.now - 500), resent: true };
    await sync(laptop, { cells: [sent], now: deviceNow });
    const at = await env.DB.prepare(`SELECT at FROM cells`).first<number>("at");
    expect(at).toBe(t.clock.now - 500);
  });

  it("keeps when a note was typed on a device whose clock is behind", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const minute = 60_000;
    const noon = t.clock.now;
    await sync(laptop, { cells: [cell("Dentist", noon)], now: noon });
    // The phone's clock is 65 minutes behind. It has the note and changes it at 12:10 without
    // a connection: its stamp is a millisecond after the laptop's, its clock says 11:05.
    const behind = 65 * minute;
    const changed = { ...cell("Dentist at 9", noon + 1), typed: noon + 10 * minute - behind };
    t.clock.now = noon + 40 * minute;
    await sync(laptop, { cells: [cell("Dentist cancelled", t.clock.now)], now: t.clock.now });
    t.clock.now = noon + 70 * minute;
    await sync(phone, { cells: [changed], now: t.clock.now - behind });

    expect(await env.DB.prepare(`SELECT value FROM cells`).first("value")).toBe(
      "Dentist cancelled",
    );
    const { results } = await env.DB.prepare(`SELECT value, at FROM history ORDER BY at`).all();
    expect(results).toEqual([
      { value: "Dentist", at: noon },
      { value: "Dentist at 9", at: noon + 10 * minute },
      { value: "Dentist cancelled", at: noon + 40 * minute },
    ]);
  });

  it("keeps when a note was typed on a device whose clock is ahead, changed twice at once", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const minute = 60_000;
    const noon = t.clock.now;
    await sync(laptop, { cells: [cell("Dentist", noon)], now: noon });
    // The phone's clock is an hour ahead. Without a connection it changes the note twice in one
    // millisecond at 12:10, so its stamp is a millisecond after its last key.
    const ahead = 60 * minute;
    const typed = noon + 10 * minute + ahead;
    t.clock.now = noon + 20 * minute;
    await sync(laptop, { cells: [cell("Dentist cancelled", t.clock.now)], now: t.clock.now });
    t.clock.now = noon + 40 * minute;
    await sync(phone, {
      cells: [{ ...cell("Dentist at 9", typed + 1), typed }],
      now: typed + 30 * minute,
    });

    expect(await env.DB.prepare(`SELECT value FROM cells`).first("value")).toBe(
      "Dentist cancelled",
    );
    const { results } = await env.DB.prepare(`SELECT value, at FROM history ORDER BY at`).all();
    expect(results).toEqual([
      { value: "Dentist", at: noon },
      { value: "Dentist at 9", at: noon + 10 * minute + 1 },
      { value: "Dentist cancelled", at: noon + 20 * minute },
    ]);
  });

  it("keeps a note typed over another while the clock was behind, set right before it is sent", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const minute = 60_000;
    const noon = t.clock.now;
    await sync(laptop, { cells: [cell("Dentist at 9", noon)], now: noon });
    // The phone's clock is 5 minutes behind when it changes the note at 12:01. Then the clock is
    // set, to a little ahead, before the note goes out.
    const changed = { ...cell("Dentist at 10", noon + 1), typed: noon + minute - 5 * minute };
    t.clock.now = noon + 2 * minute;
    await sync(phone, { cells: [changed], now: t.clock.now + 40 });

    expect(await env.DB.prepare(`SELECT value, at FROM cells`).first()).toEqual({
      value: "Dentist at 10",
      at: noon + 1,
    });
  });

  it("keeps what was typed on while a slow request was under way", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const noon = t.clock.now;
    // "Buy" takes 400 ms to arrive. "Buy milk" is typed 200 ms after it and arrives in 50.
    t.clock.now = noon + 500;
    const first = await sync(laptop, {
      cells: [{ ...cell("Buy", noon), typed: noon }],
      now: noon + 100,
    });
    t.clock.now = noon + 1750;
    const second = await sync(laptop, {
      cursor: first.cursor,
      cells: [{ ...cell("Buy milk", noon + 200), typed: noon + 200 }],
      now: noon + 1700,
    });

    expect(first.cells).toEqual([{ ...cell("Buy", noon + 400), seq: 1 }]);
    expect(second.cells).toEqual([{ ...cell("Buy milk", noon + 401), seq: 2 }]);
    const { results } = await env.DB.prepare(`SELECT value, at FROM history`).all();
    expect(results).toEqual([{ value: "Buy milk", at: noon + 401 }]);
  });

  it("keeps it too from an app that does not say when the last key was pressed", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const noon = t.clock.now;
    t.clock.now = noon + 500;
    await sync(laptop, { cells: [cell("Buy", noon)], now: noon + 100 });
    t.clock.now = noon + 1750;
    await sync(laptop, { cells: [cell("Buy milk", noon + 200)], now: noon + 1700 });

    expect(await env.DB.prepare(`SELECT value, at FROM cells`).first()).toEqual({
      value: "Buy milk",
      at: noon + 401,
    });
  });

  it("keeps the last of two texts typed while a slow request was under way", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const noon = t.clock.now;
    t.clock.now = noon + 500;
    await sync(laptop, { cells: [{ ...cell("Buy", noon), typed: noon }], now: noon + 100 });
    // Typed over twice meanwhile: the two go out together, the older one first.
    t.clock.now = noon + 1750;
    await sync(laptop, {
      cells: [
        { ...cell("Buy milk", noon + 200), typed: noon + 200 },
        { ...cell("Call Ann", noon + 300), typed: noon + 300 },
      ],
      now: noon + 1700,
    });

    expect(await env.DB.prepare(`SELECT value, at FROM cells`).first()).toEqual({
      value: "Call Ann",
      at: noon + 402,
    });
    const { results } = await env.DB.prepare(`SELECT value FROM history ORDER BY id`).all();
    expect(results.map((r) => r.value)).toEqual(["Buy", "Buy milk", "Call Ann"]);
  });

  it("orders the texts of two browsers by their times as before", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const noon = t.clock.now;
    const typedLater = (value: string, after: number) => ({
      cells: [{ ...cell(value, noon + after), typed: noon + after }],
      now: noon + 1700,
    });
    t.clock.now = noon + 500;
    await sync(phone, { cells: [{ ...cell("Buy", noon), typed: noon }], now: noon + 100 });
    // By its own clock the laptop typed later; with its time set right, it typed earlier.
    t.clock.now = noon + 1750;
    await sync(laptop, typedLater("Buy milk", 200));
    // So did a browser that signed in after the phone signed out.
    await phone.call("/logout", {});
    await sync(await signIn(t), typedLater("Buy bread", 300));

    expect(await env.DB.prepare(`SELECT value, at FROM cells`).first()).toEqual({
      value: "Buy",
      at: noon + 400,
    });
    const { results } = await env.DB.prepare(`SELECT value, at FROM history ORDER BY at`).all();
    expect(results).toEqual([
      { value: "Buy milk", at: noon + 250 },
      { value: "Buy bread", at: noon + 350 },
      { value: "Buy", at: noon + 400 },
    ]);
  });

  it("does not take a value sent again after a restore for one typed in that browser", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const hour = 3_600_000;
    const noon = t.clock.now;
    // The laptop's clock is an hour ahead. At one it sends again what another device wrote at
    // noon, then a note it typed at half past eleven, when its own clock said half past twelve.
    t.clock.now = noon + hour;
    const now = t.clock.now + hour;
    await sync(laptop, { cells: [{ ...cell("Dentist cancelled", noon), resent: true }], now });
    const typed = noon + hour / 2;
    await sync(laptop, { cells: [{ ...cell("Dentist at 9", typed), typed }], now });

    expect(await env.DB.prepare(`SELECT value, at FROM cells`).first()).toEqual({
      value: "Dentist cancelled",
      at: noon,
    });
  });

  it("takes the time set right for a text typed after the device's clock was put back", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const minute = 60_000;
    const noon = t.clock.now;
    // The laptop's clock is ten minutes ahead when the note is typed, and is then set right.
    const ahead = noon + 10 * minute;
    await sync(laptop, { cells: [{ ...cell("Dentist at 9", ahead), typed: ahead }], now: ahead });
    // Changed a minute later: by the laptop's own clock that is nine minutes earlier.
    t.clock.now = noon + minute;
    const changed = { ...cell("Dentist at 10", t.clock.now), typed: t.clock.now };
    await sync(laptop, { cells: [changed], now: t.clock.now });

    expect(await env.DB.prepare(`SELECT value, at FROM cells`).first()).toEqual({
      value: "Dentist at 10",
      at: noon + minute,
    });
  });

  it("saves no time later than the server's own", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const noon = t.clock.now;
    // Sent as its last key was pressed, so the time it arrives is the time it is saved with.
    t.clock.now = noon + 400;
    await sync(laptop, { cells: [{ ...cell("Buy", noon), typed: noon }], now: noon });
    // The next text arrives in the same millisecond.
    await sync(laptop, {
      cells: [{ ...cell("Buy milk", noon + 200), typed: noon + 200 }],
      now: noon + 390,
    });

    const latest = (table: string) =>
      env.DB.prepare(`SELECT max(at) AS at FROM ${table}`).first<number>("at");
    expect(await latest("cells")).toBe(t.clock.now);
    expect(await latest("history")).toBe(t.clock.now);
  });

  it("hands out many changes in parts", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    const cells = Array.from({ length: 1001 }, (_, i) => cell(`n${i}`, now - 1000, `row${i}`));
    await sync(laptop, { cells, now });
    const first = await sync(phone, {});
    expect(first.cells).toHaveLength(1000);
    expect(first.more).toBe(true);
    const second = await sync(phone, { cursor: first.cursor });
    expect(second.cells.map((c) => c.value)).toEqual(["n1000"]);
    expect(second.more).toBe(false);
  });

  it("hands out long notes a few at a time", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    const long = (i: number) => cell(String(i % 10).repeat(100_000), now - 1000, `row${i}`);
    for (let i = 0; i < 40; i += 5) {
      const cells = Array.from({ length: 5 }, (_, j) => long(i + j));
      await sync(laptop, { cells, now });
    }
    const replies: Reply[] = [];
    let cursor = 0;
    do {
      replies.push(await sync(phone, { cursor }));
      cursor = replies.at(-1)!.cursor;
    } while (replies.at(-1)!.more && replies.length < 10);
    expect(replies.map((r) => r.cells.length)).toEqual([10, 10, 10, 10, 0]);
    expect(replies.flatMap((r) => r.cells.map((c) => c.row))).toEqual(
      Array.from({ length: 40 }, (_, i) => `row${i}`),
    );
  });

  it("keeps the notes of different accounts apart", async () => {
    const t = testApp();
    const { sync, laptop } = await twoDevices(t);
    await sync(laptop, { cells: [cell("private", t.clock.now)] });
    const ben = await signUp(t, "ben@example.com");
    const reply = await ben.browser.json<Reply>("/sync", {
      app: 1,
      user: ben.user.id,
      cursor: 0,
      layoutVersion: 0,
      cells: [],
    });
    expect(reply.cells).toEqual([]);
  });

  it("refuses notes that a device kept for another account", async () => {
    const t = testApp();
    const { laptop, user } = await twoDevices(t);
    const res = await laptop.call("/sync", {
      app: 1,
      user: user.id + 1,
      cursor: 0,
      layoutVersion: 0,
      cells: [cell("x", t.clock.now)],
    });
    expect(res.status).toBe(409);
    expect(await env.DB.prepare(`SELECT count(*) AS n FROM cells`).first("n")).toBe(0);
  });

  it("refuses a tab that still shows the account signed in before on the browser", async () => {
    const t = testApp();
    const anna = await signUp(t);
    const ben = await signUp(t, "ben@example.com");
    const tab = (user: { id: number }) => ({ "x-account": String(user.id) });
    const layout = { base: 0, layout: starterLayout("en") };

    expect((await ben.browser.call("/layout", layout, tab(anna.user))).status).toBe(401);
    expect((await ben.browser.call("/changes", undefined, tab(anna.user))).status).toBe(401);
    expect((await ben.browser.call("/layout", layout, tab(ben.user))).status).toBe(200);
    // An app from before the tabs named their account can't be told from such a tab: it updates.
    ben.browser.account = "";
    expect((await ben.browser.call("/changes")).status).toBe(426);
    expect((await ben.browser.call("/history")).status).toBe(426);
    expect((await ben.browser.call("/changes", undefined, tab(ben.user))).status).toBe(200);
  });

  it("still takes the notes of an app from before the tabs named their account", async () => {
    const t = testApp();
    const { laptop, user } = await twoDevices(t);
    laptop.account = "";
    const body = { app: 1, cursor: 0, layoutVersion: 0, cells: [cell("x", t.clock.now)] };
    expect((await laptop.call("/sync", { ...body, user: user.id + 1 })).status).toBe(409);
    expect((await laptop.call("/sync", { ...body, user: user.id })).status).toBe(200);
    expect(await env.DB.prepare(`SELECT count(*) AS n FROM cells`).first("n")).toBe(1);
    expect((await laptop.call("/changes")).status).toBe(426);
  });

  it("starts a device over when the database was restored from a backup", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    await sync(laptop, { cells: [cell("a", t.clock.now, "r1"), cell("b", t.clock.now, "r2")] });
    const reply = await sync(phone, { cursor: 500 });
    expect(reply.cells.map((c) => c.value)).toEqual(["a", "b"]);
    expect(reply.restart).toBe(true);
  });

  it("starts every device of the account over when one finds the database put back", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const ben = await signUp(t, "ben@example.com");
    const syncBen = () =>
      ben.browser.json<Reply>("/sync", {
        app: 1,
        user: ben.user.id,
        cursor: 0,
        layoutVersion: 0,
        cells: [],
      });
    const now = t.clock.now;
    const notes = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, i) =>
        cell(`n${from + i}`, now - 1000, `row${from + i}`),
      );
    await sync(laptop, { cells: notes(0, 5), now });
    const { cursor: phoneAt, epoch } = await sync(phone, {});
    const { cursor: laptopAt } = await sync(laptop, { cells: notes(5, 40), now });
    expect([phoneAt, laptopAt]).toEqual([5, 40]);

    // The database is put back to a copy made at change 2, and nobody runs `admin epoch`.
    await env.DB.prepare(`UPDATE users SET seq = 2`).run();
    const restarted = await sync(laptop, { cursor: laptopAt, cells: notes(10, 40), now });
    expect(restarted.restart).toBe(true);
    expect(restarted.epoch).not.toBe(epoch);
    // The laptop sent 30 notes again: the phone's position is below the database's, yet it
    // starts over too.
    expect((await sync(phone, { cursor: phoneAt })).epoch).toBe(restarted.epoch);
    expect((await syncBen()).epoch).toBe(epoch);

    await env.DB.prepare(`UPDATE meta SET value = 'restored' WHERE key = 'epoch'`).run();
    expect((await sync(phone, { cursor: phoneAt })).epoch).toMatch(/^restored\.[0-9a-f]{16}$/);
    expect((await syncBen()).epoch).toBe("restored");
  });

  it("tells every device the epoch, which changes when the database is restored", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const { epoch } = await sync(laptop, {});
    expect(epoch).toMatch(/^[0-9a-f]{16}$/);
    expect((await sync(phone, {})).epoch).toBe(epoch);
    await env.DB.prepare(`UPDATE meta SET value = 'restored' WHERE key = 'epoch'`).run();
    expect((await sync(phone, {})).epoch).toBe("restored");
  });

  it("saves the other cells when one is too long to keep", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    const book = cell("x".repeat(100_001), now - 2000, "2027-01-06");
    const reply = await sync(laptop, {
      cells: [cell("before", now - 3000), book, cell("after", now - 1000, "2027-01-07")],
      now,
    });
    expect(reply.refused).toEqual([
      { page: "log", row: "2027-01-06", col: "note", at: now - 2000, reason: "too long" },
    ]);
    const kept = (await sync(phone, {})).cells.map((c) => c.value);
    expect(kept).toEqual(["before", "after"]);
  });

  it("keeps half of an emoji, sent by an older app, as one replacement sign", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    await sync(laptop, { cells: [cell("a\uD83Db 🙂", now - 1000)], now });
    expect((await sync(phone, {})).cells).toMatchObject([cell("a\uFFFDb 🙂", now - 1000)]);
    const kept = await env.DB.prepare(`SELECT value FROM history`).first<string>("value");
    expect(kept).toBe("a\uFFFDb 🙂");
  });

  it("asks an app older than the server to update", async () => {
    const t = testApp();
    const { laptop, user } = await twoDevices(t);
    const res = await laptop.call("/sync", {
      user: user.id,
      cursor: 0,
      layoutVersion: 0,
      cells: [],
    });
    expect(res.status).toBe(426);
  });

  it("asks the first app to update before it takes a notebook of projects", async () => {
    const t = testApp();
    const { laptop, phone, user, sync } = await twoDevices(t);
    const now = t.clock.now;
    const projects = {
      v: 1,
      lang: "en",
      fontSize: 20,
      pages: [{ id: "desk", kind: "desk", title: "Today" }],
    };
    expect(await laptop.json("/layout", { base: 0, layout: projects })).toEqual({
      version: 1,
      layout: projects,
    });
    const first = await phone.call("/sync", {
      app: 1,
      user: user.id,
      cursor: 0,
      layoutVersion: 0,
      cells: [cell("bought milk", now)],
      now,
    });
    expect(first.status).toBe(426);
    expect(await env.DB.prepare(`SELECT count(*) AS n FROM cells`).first("n")).toBe(0);
    expect((await sync(phone, { app: 2 })).layout).toEqual({ version: 1, data: projects });
  });
});

describe("layout", () => {
  it("changes from tables to projects and back only while the notebook is empty", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const now = t.clock.now;
    const paper = paperLayout("en");
    const projects = projectsLayout(builtInTemplates("en")[0], "en");
    expect(await laptop.json("/layout", { base: 0, layout: paper })).toEqual({
      version: 1,
      layout: paper,
    });
    // The rows a paper calendar starts with are not the owner's notes.
    const rows = starterCells(paperRows("en")).map(([page, row, col, value]) => ({
      page,
      row,
      col,
      value,
      at: now,
    }));
    await sync(laptop, { layoutVersion: 1, cells: rows, now });
    expect(await laptop.json("/layout", { base: 1, layout: projects })).toMatchObject({
      version: 2,
    });
    expect(await laptop.json("/layout", { base: 2, layout: paper })).toMatchObject({ version: 3 });

    const hours = { page: "work", row: "2027-01-05", col: "hours", value: "3", at: now };
    await sync(laptop, { layoutVersion: 3, cells: [hours], now });
    const refused = await laptop.call("/layout", { base: 3, layout: projects });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      errors: ["a notebook that holds notes keeps tables or projects"],
    });
    // Tables change as before.
    const bigger = { ...paper, fontSize: 24 };
    expect(await laptop.json("/layout", { base: 3, layout: bigger })).toMatchObject({ version: 4 });
  });

  it("starts a notebook again from the first screen only while the account holds no notes", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    const [research, sport] = builtInTemplates("en");
    await laptop.json("/layout", { base: 0, layout: projectsLayout(research, "en"), fresh: true });
    const second = projectsLayout(sport, "en");
    expect(await laptop.json("/layout", { base: 1, layout: second, fresh: true })).toMatchObject({
      version: 2,
    });

    // The phone writes a line; the laptop hasn't synced since, looks empty and starts again.
    const line = {
      page: second.pages[1].id,
      row: "2027-01-05",
      col: "text",
      value: "Ran",
      at: now,
    };
    await sync(phone, { layoutVersion: 2, cells: [line], now });
    const third = projectsLayout(research, "en");
    const refused = await laptop.call("/layout", { base: 2, layout: third, fresh: true });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ version: 2 });

    // Changing the notebook as it is goes on as before.
    const bigger = { ...second, fontSize: 24 };
    expect(await laptop.json("/layout", { base: 2, layout: bigger })).toMatchObject({ version: 3 });
  });

  it("brings back a layout of the other kind only while the notebook is empty", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const now = t.clock.now;
    const projects = projectsLayout(builtInTemplates("en")[0], "en");
    await laptop.json("/layout", { base: 0, layout: paperLayout("en"), fresh: true });
    await laptop.json("/layout", { base: 1, layout: projects, fresh: true });
    expect((await laptop.call("/layout/restore", { base: 2, version: 1 })).status).toBe(200);
    expect((await laptop.call("/layout/restore", { base: 3, version: 2 })).status).toBe(200);

    const line = {
      page: projects.pages[1].id,
      row: "2027-01-05",
      col: "text",
      value: "Read",
      at: now,
    };
    await sync(laptop, { layoutVersion: 4, cells: [line], now });
    const refused = await laptop.call("/layout/restore", { base: 4, version: 1 });
    expect(refused.status).toBe(400);
    expect((await sync(laptop, { app: 2, layoutVersion: 0 })).layout?.version).toBe(4);
  });

  it("reads numbers as they were typed after the language changes", async () => {
    const t = testApp();
    const { laptop, phone, user, sync } = await twoDevices(t);
    const now = t.clock.now;
    const polish = paperLayout("pl");
    const english = { ...polish, lang: "en" as const };
    const pinned = { ...english, numbers: "pl" };
    await laptop.json("/layout", { base: 0, layout: polish });
    // 6200 in Polish, 6.2 in English.
    const hours = { page: "work", row: "2027-01-05", col: "hours", value: "6.200", at: now };
    await sync(laptop, { layoutVersion: 1, cells: [hours], now });

    expect(await laptop.json("/layout", { base: 1, layout: english })).toEqual({
      version: 2,
      layout: pinned,
    });
    expect((await sync(phone, { app: 3 })).layout).toEqual({ version: 2, data: pinned });
    // An app that would read them in English updates first.
    const old = await phone.call("/sync", {
      app: 2,
      user: user.id,
      cursor: 0,
      layoutVersion: 0,
      cells: [],
    });
    expect(old.status).toBe(426);
    // The app can't be told to read them otherwise, and going back to Polish leaves no trace.
    const otherwise = { ...english, numbers: "en" };
    expect(await laptop.json("/layout", { base: 2, layout: otherwise })).toEqual({
      version: 3,
      layout: pinned,
    });
    expect(await laptop.json("/layout", { base: 3, layout: polish })).toEqual({
      version: 4,
      layout: polish,
    });
    // Bringing back the English version brings back its way of reading numbers too.
    expect(await laptop.json("/layout/restore", { base: 4, version: 2 })).toEqual({ version: 5 });
    expect((await sync(phone, { app: 3, layoutVersion: 4 })).layout).toEqual({
      version: 5,
      data: pinned,
    });
  });

  it("reads numbers in the new language while nothing is written", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const now = t.clock.now;
    const polish = paperLayout("pl");
    await laptop.json("/layout", { base: 0, layout: polish });
    // The rows a paper calendar starts with are not the owner's notes.
    const rows = starterCells(paperRows("pl")).map(([page, row, col, value]) => ({
      page,
      row,
      col,
      value,
      at: now,
    }));
    await sync(laptop, { layoutVersion: 1, cells: rows, now });
    const english = paperLayout("en");

    expect(await laptop.json("/layout", { base: 1, layout: english })).toEqual({
      version: 2,
      layout: english,
    });
  });

  it("has none until the first one is saved, then reaches every device", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    expect((await sync(laptop, {})).layout).toBeUndefined();

    const layout = starterLayout("en");
    expect(await laptop.json("/layout", { base: 0, layout })).toEqual({ version: 1, layout });
    expect((await sync(phone, { layoutVersion: 0 })).layout).toEqual({ version: 1, data: layout });
    expect((await sync(phone, { layoutVersion: 1 })).layout).toBeUndefined();
  });

  it("takes back a device's newer layout after the database was put back", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    await laptop.json("/layout", { base: 0, layout: starterLayout("en") });
    // The phone held version 7 before the database went back to version 1.
    const kept = { ...starterLayout("pl"), pages: starterLayout("pl").pages.slice(0, 1) };
    expect((await sync(phone, { layoutVersion: 7 })).layoutAhead).toBe(true);
    expect((await sync(laptop, { layoutVersion: 1 })).layoutAhead).toBeUndefined();

    expect(await phone.json("/layout/resend", { version: 7, layout: kept })).toEqual({
      version: 7,
    });
    expect((await sync(laptop, { layoutVersion: 1 })).layout).toEqual({ version: 7, data: kept });
    expect((await sync(phone, { layoutVersion: 7 })).layoutAhead).toBeUndefined();
    // A device that held one the server keeps takes the newest instead of sending its own.
    const older = await laptop.call("/layout/resend", { version: 1, layout: starterLayout("en") });
    expect(older.status).toBe(409);
    expect(await laptop.json("/layout", { base: 7, layout: starterLayout("en") })).toMatchObject({
      version: 8,
    });
    const versions = await env.DB.prepare(`SELECT version FROM layouts ORDER BY version`).all();
    expect(versions.results.map((r) => r.version)).toEqual([1, 7, 8]);
  });

  it("takes back a device's layout as it is, whatever language it reads numbers in", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    await laptop.json("/layout", { base: 0, layout: paperLayout("pl") });
    const hours = { page: "work", row: "2027-01-05", col: "hours", value: "6.200", at: now };
    await sync(laptop, { layoutVersion: 1, cells: [hours], now });
    // The phone held version 7 before the database went back to version 1.
    const english = paperLayout("en");

    expect(await phone.json("/layout/resend", { version: 7, layout: english })).toEqual({
      version: 7,
    });
    expect((await sync(laptop, { layoutVersion: 1 })).layout).toEqual({
      version: 7,
      data: english,
    });
  });

  it("keeps both layouts when a device's would hide a tab added since the database was put back", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const all = starterLayout("en");
    const fewer = { ...all, pages: all.pages.slice(0, 1) };
    await laptop.json("/layout", { base: 0, layout: fewer });
    // Since the database went back to version 1, the laptop added a tab and wrote in it.
    await laptop.json("/layout", { base: 1, layout: all });
    const note = { page: all.pages[1].id, row: "2027-01-05", col: "note", value: "Dentist" };
    await sync(laptop, { layoutVersion: 2, cells: [{ ...note, at: t.clock.now }] });

    // The phone held version 7 from before the database was put back: bigger text, no such tab.
    const theirs = { ...fewer, fontSize: 24 };
    expect(await phone.json("/layout/resend", { version: 7, layout: theirs })).toEqual({
      version: 8,
    });
    expect((await sync(phone, { layoutVersion: 7 })).layout).toEqual({ version: 8, data: all });
    expect((await sync(laptop, { layoutVersion: 2 })).layout).toEqual({ version: 8, data: all });
    const saved = await env.DB.prepare(
      `SELECT version, body, restores FROM layouts ORDER BY version`,
    ).all<{ version: number; body: string; restores: number | null }>();
    expect(saved.results.map((r) => [r.version, JSON.parse(r.body), r.restores])).toEqual([
      [1, fewer, null],
      [2, all, null],
      [7, theirs, null],
      [8, all, 2],
    ]);
    // The phone's can be brought back.
    expect(await phone.json("/layout/restore", { base: 8, version: 7 })).toEqual({ version: 9 });
  });

  it("keeps a device's layout when the account reached its number since the database was put back", async () => {
    const t = testApp();
    const { laptop, phone } = await twoDevices(t);
    const all = starterLayout("en");
    await laptop.json("/layout", { base: 0, layout: all });
    // Since the database went back to version 1 the laptop saved version 2, and the phone held
    // a version 2 of its own from before.
    const since = { ...all, fontSize: 24 };
    await laptop.json("/layout", { base: 1, layout: since });
    const theirs = { ...all, fontSize: 30 };

    expect(await phone.json("/layout/resend", { version: 2, layout: theirs })).toEqual({
      version: 4,
    });
    // Sent again after an answer that was lost, or one the server keeps: nothing more is saved.
    expect((await phone.call("/layout/resend", { version: 2, layout: theirs })).status).toBe(409);
    expect((await laptop.call("/layout/resend", { version: 1, layout: all })).status).toBe(409);
    const saved = await env.DB.prepare(
      `SELECT version, body, restores FROM layouts ORDER BY version`,
    ).all<{ version: number; body: string; restores: number | null }>();
    expect(saved.results.map((r) => [r.version, JSON.parse(r.body), r.restores])).toEqual([
      [1, all, null],
      [2, since, null],
      [3, theirs, null],
      [4, since, 2],
    ]);
    expect(await phone.json("/layout/restore", { base: 4, version: 3 })).toEqual({ version: 5 });
  });

  it("keeps neither layout when another device changed it first", async () => {
    const t = testApp();
    const { laptop, user } = await twoDevices(t);
    const all = starterLayout("en");
    await laptop.json("/layout", { base: 0, layout: all });
    await laptop.json("/layout", { base: 1, layout: { ...all, fontSize: 24 } });
    // A phone's layout came back just as the laptop saved version 2.
    const theirs = { ...all, fontSize: 30 };
    expect(await keepBoth(env.DB, user.id, 1, all, theirs, 7, t.clock.now)).toBeNull();
    const versions = await env.DB.prepare(`SELECT version FROM layouts ORDER BY version`).all();
    expect(versions.results.map((r) => r.version)).toEqual([1, 2]);
  });

  it("saves no layout beside the newest when another device changed it first", async () => {
    const t = testApp();
    const { laptop, user } = await twoDevices(t);
    await laptop.json("/layout", { base: 0, layout: starterLayout("en") });
    // A phone gave back version 7 just after this save read version 1.
    const body = JSON.stringify(starterLayout("pl"));
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO layouts (user, version, body, at) VALUES (?, 7, ?, 0)`).bind(
        user.id,
        body,
      ),
      env.DB.prepare(`UPDATE users SET layout = 7 WHERE id = ?`).bind(user.id),
    ]);
    expect(await saveLayout(env.DB, user.id, 1, starterLayout("en"), t.clock.now)).toBeNull();
    const versions = await env.DB.prepare(`SELECT version FROM layouts ORDER BY version`).all();
    expect(versions.results.map((r) => r.version)).toEqual([1, 7]);
  });

  it("refuses a change made to an older version", async () => {
    const t = testApp();
    const { laptop, phone } = await twoDevices(t);
    await laptop.json("/layout", { base: 0, layout: starterLayout("en") });
    const res = await phone.call("/layout", { base: 0, layout: starterLayout("pl") });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ version: 1 });
  });

  it("answers with an error, not a conflict, when the database can't save it", async () => {
    const t = testApp();
    const { laptop } = await twoDevices(t);
    const db = env.DB;
    t.bindings.DB = new Proxy(db, {
      get(target, key) {
        if (key === "batch") {
          return () => Promise.reject(new Error("D1_ERROR: database or disk is full: SQLITE_FULL"));
        }
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const res = await laptop.call("/layout", { base: 0, layout: starterLayout("en") });
    expect(res.status).toBe(500);
  });

  it("refuses a layout with mistakes", async () => {
    const t = testApp();
    const { laptop } = await twoDevices(t);
    const broken = { ...starterLayout("en"), fontSize: 8 };
    const res = await laptop.call("/layout", { base: 0, layout: broken });
    expect(res.status).toBe(400);
    const { errors } = (await res.json()) as { errors: string[] };
    expect(errors).toEqual(["fontSize: Invalid value: Expected >=16 but received 8"]);
  });
});
