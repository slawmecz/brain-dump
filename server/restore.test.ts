import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { signUp, testApp, type TestApp } from "./test-helpers";

const MIN = 60_000;

const note = (value: string, at: number) => ({
  page: "log",
  row: "2027-01-05",
  col: "note",
  value,
  at,
});

type Note = ReturnType<typeof note>;

async function account(t: TestApp) {
  const { browser, user } = await signUp(t);
  return (cells: Note[]) =>
    browser.json("/sync", { app: 1, user: user.id, cursor: 0, layoutVersion: 0, cells });
}

async function versions(): Promise<string[]> {
  const { results } = await env.DB.prepare(`SELECT value FROM history ORDER BY at, id`).all<{
    value: string;
  }>();
  return results.map((r) => r.value);
}

const current = () => env.DB.prepare(`SELECT value FROM cells`).first<string>("value");

describe("sending a copy back", () => {
  // As a copy can hold them: "Dent" and "Dentysta" are typed on within ten minutes, yet kept
  // apart, because the device sent them together.
  const copy = (start: number) => [
    note("Dent", start),
    note("Dentysta", start + 2 * MIN),
    note("Dentysta 9:00", start + 30 * MIN),
  ];

  it("keeps every version when the newest comes first, however often it is sent", async () => {
    const t = testApp();
    const start = t.clock.now;
    t.clock.now += 60 * MIN;
    const send = await account(t);
    for (const version of copy(start).reverse()) await send([version]);
    expect(await versions()).toEqual(["Dent", "Dentysta", "Dentysta 9:00"]);
    expect(await current()).toBe("Dentysta 9:00");

    for (const version of copy(start).reverse()) await send([version]);
    expect(await versions()).toEqual(["Dent", "Dentysta", "Dentysta 9:00"]);
  });

  it("keeps the versions an account still has", async () => {
    const t = testApp();
    const start = t.clock.now;
    t.clock.now += 60 * MIN;
    const send = await account(t);
    await send([note("Dent", start)]);
    await send(copy(start).reverse());
    expect(await versions()).toEqual(["Dent", "Dentysta", "Dentysta 9:00"]);
  });

  it("would lose a version sent oldest first", async () => {
    const t = testApp();
    const start = t.clock.now;
    t.clock.now += 60 * MIN;
    const send = await account(t);
    for (const version of copy(start)) await send([version]);
    expect(await versions()).toEqual(["Dentysta", "Dentysta 9:00"]);
  });
});
