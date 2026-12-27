import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { starterLayout } from "../src/core/layout";
import { signIn, signUp, testApp, type TestApp } from "./test-helpers";

interface Reply {
  cursor: number;
  cells: { page: string; row: string; col: string; value: string; at: number }[];
  more: boolean;
  layout?: { version: number; data: unknown };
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
    device.json<Reply>("/sync", { user: user.id, cursor: 0, layoutVersion: 0, cells: [], ...body });
  return { laptop, phone, user, sync };
}

describe("sync", () => {
  it("brings edits from one device to another", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    await sync(laptop, { cells: [cell("dentist at 9", now - 5000)], now });
    const reply = await sync(phone, {});
    expect(reply.cells).toEqual([cell("dentist at 9", now - 5000)]);
    expect(reply.more).toBe(false);
    expect((await sync(phone, { cursor: reply.cursor })).cells).toEqual([]);
  });

  it("keeps the later of two edits and hands it to the device that lost", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    await sync(laptop, { cells: [cell("later", now - 1000)], now });
    const reply = await sync(phone, { cells: [cell("earlier", now - 9000)], now });
    expect(reply.cells).toEqual([cell("later", now - 1000)]);
    const stored = await env.DB.prepare(`SELECT value FROM cells`).first<string>("value");
    expect(stored).toBe("later");
  });

  it("clears a cell with an empty value", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    const now = t.clock.now;
    await sync(laptop, { cells: [cell("x", now - 2000)], now });
    await sync(laptop, { cells: [cell("", now - 1000)], now });
    expect((await sync(phone, {})).cells).toEqual([cell("", now - 1000)]);
  });

  it("corrects the time of a device whose clock is behind", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const deviceNow = t.clock.now - 60_000;
    await sync(laptop, { cells: [cell("x", deviceNow - 500)], now: deviceNow });
    const at = await env.DB.prepare(`SELECT at FROM cells`).first<number>("at");
    expect(at).toBe(t.clock.now - 500);
  });

  it("keeps the history as one version per cell for each ten minutes", async () => {
    const t = testApp();
    const { laptop, sync } = await twoDevices(t);
    const start = t.clock.now;
    t.clock.now += 60 * 60_000;
    await sync(laptop, { cells: [cell("D", start)] });
    await sync(laptop, { cells: [cell("Dentist", start + 2 * 60_000)] });
    await sync(laptop, { cells: [cell("Dentist at 9", start + 15 * 60_000)] });
    const history = await env.DB.prepare(`SELECT value FROM history ORDER BY at`).all();
    expect(history.results).toEqual([{ value: "Dentist" }, { value: "Dentist at 9" }]);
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

  it("keeps the notes of different accounts apart", async () => {
    const t = testApp();
    const { sync, laptop } = await twoDevices(t);
    await sync(laptop, { cells: [cell("private", t.clock.now)] });
    const ben = await signUp(t, "ben@example.com");
    const reply = await ben.browser.json<Reply>("/sync", {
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
      user: user.id + 1,
      cursor: 0,
      layoutVersion: 0,
      cells: [cell("x", t.clock.now)],
    });
    expect(res.status).toBe(409);
    expect(await env.DB.prepare(`SELECT count(*) AS n FROM cells`).first("n")).toBe(0);
  });

  it("starts a device over when the database was restored from a backup", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    await sync(laptop, { cells: [cell("a", t.clock.now, "r1"), cell("b", t.clock.now, "r2")] });
    const reply = await sync(phone, { cursor: 500 });
    expect(reply.cells.map((c) => c.value)).toEqual(["a", "b"]);
  });
});

describe("layout", () => {
  it("has none until the first one is saved, then reaches every device", async () => {
    const t = testApp();
    const { laptop, phone, sync } = await twoDevices(t);
    expect((await sync(laptop, {})).layout).toBeUndefined();

    const layout = starterLayout("en");
    expect(await laptop.json("/layout", { base: 0, layout })).toEqual({ version: 1 });
    expect((await sync(phone, { layoutVersion: 0 })).layout).toEqual({ version: 1, data: layout });
    expect((await sync(phone, { layoutVersion: 1 })).layout).toBeUndefined();
  });

  it("refuses a change made to an older version", async () => {
    const t = testApp();
    const { laptop, phone } = await twoDevices(t);
    await laptop.json("/layout", { base: 0, layout: starterLayout("en") });
    const res = await phone.call("/layout", { base: 0, layout: starterLayout("pl") });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ version: 1 });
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
