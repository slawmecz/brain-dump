import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Layout } from "../src/core/layout";
import { DAILY_VERSIONS, STORED_LIMIT } from "./allowance";
import { writeNotes, type Entry } from "./notes";
import { DAY, signUp, testApp } from "./test-helpers";

const layout: Layout = {
  v: 1,
  lang: "pl",
  fontSize: 20,
  pages: [
    {
      id: "log",
      kind: "days",
      title: "Praca",
      fields: [
        { id: "hours", label: "Godz.", type: "number" },
        { id: "note", label: "Notatka" },
        { id: "total", label: "Razem", formula: "hours", running: true },
      ],
    },
    { id: "weight", kind: "months", title: "Waga", fields: [{ id: "anna", label: "Anna" }] },
    { id: "sport", kind: "items", title: "Sport", groups: [{ id: "gym", label: "Siłownia" }] },
    {
      id: "money",
      kind: "ledger",
      title: "Pieniądze",
      fields: [
        { id: "in", label: "Wpływy" },
        { id: "out", label: "Wydatki" },
      ],
    },
    { id: "notes", kind: "list", title: "Notatki", fields: [{ id: "text", label: "Treść" }] },
    {
      id: "shop",
      kind: "list",
      title: "Zakupy",
      monthly: true,
      fields: [
        { id: "what", label: "Co" },
        { id: "cost", label: "Koszt", type: "number" },
      ],
      monthFields: [{ id: "budget", label: "Budżet", type: "number" }],
    },
  ],
};

async function setup() {
  const t = testApp();
  const { browser, user } = await signUp(t);
  await browser.json("/layout", { base: 0, layout });
  const day = t.clock.now - DAY;
  const seed = [
    { page: "log", row: "2027-01-04", col: "note", value: "Dentysta 9:00", at: day },
    { page: "sport", row: "legs", col: "name", value: "Nogi", at: day },
    { page: "sport", row: "legs", col: "group", value: "gym", at: day },
    { page: "sport", row: "old", col: "name", value: "Stare", at: day },
    { page: "sport", row: "old", col: "hidden", value: "1", at: day },
    { page: "money", row: "rent", col: "name", value: "Czynsz", at: day },
  ];
  const sync = (cursor: number, cells: object[] = []) =>
    browser.json<{
      cursor: number;
      cells: { page: string; row: string; col: string; value: string }[];
    }>("/sync", { app: 1, user: user.id, cursor, layoutVersion: 1, cells, now: t.clock.now });
  const { cursor } = await sync(0, seed);
  const write = (entries: Entry[], replace = false) =>
    writeNotes(env.DB, user.id, layout, entries, replace, t.clock.now);
  const cells = async () =>
    (await env.DB.prepare(`SELECT page, row, col, value FROM cells ORDER BY page, row, col`).all())
      .results;
  const versions = async (page: string, row: string, col: string) =>
    (
      await env.DB.prepare(
        `SELECT value FROM history WHERE page = ? AND row = ? AND col = ? ORDER BY at, id`,
      )
        .bind(page, row, col)
        .all<{ value: string }>()
    ).results.map((h) => h.value);
  return { t, user, sync, cursor, write, cells, versions };
}

const entry = (tab: string, row: string, column: string, value: string) => ({
  tab,
  row,
  column,
  value,
});

describe("notes written by the assistant", () => {
  it("are saved like typed ones, and a device gets them on its next sync", async () => {
    const { sync, cursor, write, versions } = await setup();
    const result = await write([
      entry("log", "2027-01-05", "hours", "7"),
      entry("weight", "2027-01", "anna", "62,5"),
    ]);
    expect(result).toEqual({
      written: [
        { page: "log", row: "2027-01-05", col: "hours", value: "7", was: "" },
        { page: "weight", row: "2027-01", col: "anna", value: "62,5", was: "" },
      ],
      text: 'Written: Praca · 5 stycznia 2027 · Godz.: "7"; Waga · styczeń 2027 · Anna: "62,5".',
    });
    const { cells } = await sync(cursor);
    expect(cells.map((c) => [c.page, c.row, c.col, c.value])).toEqual([
      ["log", "2027-01-05", "hours", "7"],
      ["weight", "2027-01", "anna", "62,5"],
    ]);
    expect(await versions("log", "2027-01-05", "hours")).toEqual(["7"]);
  });

  it("don't replace other text without the owner's yes, and the old text stays in the history", async () => {
    const { write, cells, versions } = await setup();
    const before = await cells();
    const refused = await write([
      entry("log", "2027-01-05", "hours", "8"),
      entry("log", "2027-01-04", "note", "Kupić chleb"),
    ]);
    expect(refused).toEqual({
      error:
        'Nothing was written. These cells already hold other text: Praca · 4 stycznia 2027 · Notatka: "Dentysta 9:00". ' +
        "Tell the owner what is there and ask whether to replace it or add to it.",
    });
    expect(await cells()).toEqual(before);

    const agreed = await write(
      [entry("log", "2027-01-04", "note", "Dentysta 9:00, kupić chleb")],
      true,
    );
    expect(agreed).toMatchObject({
      written: [{ value: "Dentysta 9:00, kupić chleb", was: "Dentysta 9:00" }],
    });
    expect(await versions("log", "2027-01-04", "note")).toEqual([
      "Dentysta 9:00",
      "Dentysta 9:00, kupić chleb",
    ]);

    const cleared = await write([entry("log", "2027-01-04", "note", "")], true);
    expect(cleared).toMatchObject({ written: [{ value: "", was: "Dentysta 9:00, kupić chleb" }] });
    expect(await versions("log", "2027-01-04", "note")).toHaveLength(3);
  });

  it("write nothing when any entry has no place in the tables", async () => {
    const { write, cells } = await setup();
    const before = await cells();
    const wrong: Entry[][] = [
      [entry("log", "2027-01-05", "hours", "7"), entry("log", "2027-01-05", "total", "9")],
      [entry("log", "2027-02-30", "hours", "7")],
      [entry("log", "5 stycznia", "hours", "7")],
      [entry("trips", "2027-01-05", "who", "Anna")],
      [entry("log", "2027-01-05", "hours", "7"), entry("log", "2027-01-05", "hours", "8")],
      [entry("sport", "Nogi", "hidden", "1")],
      [entry("sport", "Nogi", "order", "1")],
      [entry("sport", "Nogi", "group", "nowhere")],
      [entry("notes", "r1", "text", "zmiana")],
      [entry("shop", "new1", "what", "Chleb")],
      [entry("notes", "2027-01/new1", "text", "x")],
      [entry("log", "new1", "hours", "7")],
    ];
    for (const entries of wrong) {
      const result = await write(entries);
      expect(result, JSON.stringify(entries)).toMatchObject({
        error: expect.stringMatching(/^Nothing was written\. /),
      });
    }
    expect(await cells()).toEqual(before);
  });

  it("find items by the name the owner uses, and add new items and rows", async () => {
    const { write, cells } = await setup();
    expect(await write([entry("sport", " nogi ", "2027-01-05", "×")])).toMatchObject({
      written: [{ page: "sport", row: "legs", col: "2027-01-05", value: "×" }],
    });
    expect(await write([entry("money", "Czynsz", "2027-01:out", "1200")])).toMatchObject({
      written: [{ page: "money", row: "rent", col: "2027-01:out", value: "1200" }],
    });
    // A hidden item is not there for the assistant either; it is told what is.
    expect(await write([entry("sport", "Stare", "2027-01-05", "×")])).toEqual({
      error: "Nothing was written. There is no item called Stare in Sport. Its items: Nogi.",
    });

    const climb = await write([
      entry("sport", "new1", "name", "Wspinaczka"),
      entry("sport", "new1", "group", "gym"),
      entry("sport", "new1", "2027-01-05", "×"),
      entry("notes", "new1", "text", "Przepis na pierogi"),
      entry("notes", "new2", "text", "Telefon do hydraulika"),
      entry("shop", "2027-01/new1", "what", "Chleb"),
      entry("shop", "2027-01/new1", "cost", "5"),
      entry("shop", "2027-01", "budget", "300"),
    ]);
    if (!("written" in climb)) throw new Error(climb.error);
    const rows = climb.written.map((w) => w.row);
    expect(new Set(rows.slice(0, 3)).size).toBe(1);
    expect(rows[3]).not.toBe(rows[4]);
    expect(rows[5]).toMatch(/^2027-01\/\w+$/);
    expect(rows[6]).toBe(rows[5]);
    expect(rows[7]).toBe("2027-01");
    expect(climb.text).toContain('Sport · Wspinaczka · nazwa: "Wspinaczka"');
    // A row of a list with one column has no other text to be named by, as in the History.
    expect(climb.text).toContain('Notatki · wiersz · Treść: "Przepis na pierogi"');
    expect(climb.text).toContain('Zakupy · styczeń 2027 · Chleb · Koszt: "5"');
    expect((await cells()).filter((c) => c.row === rows[0])).toHaveLength(3);

    expect(await write([entry("sport", "new1", "2027-01-05", "×")])).toEqual({
      error: "Nothing was written. A new item in Sport needs a name: an entry in the column name.",
    });
  });

  it("say so when the notes already hold that text", async () => {
    const { write, versions } = await setup();
    expect(await write([entry("log", "2027-01-04", "note", "Dentysta 9:00")])).toEqual({
      written: [],
      text: "Those notes already say that.",
    });
    expect(await versions("log", "2027-01-04", "note")).toEqual(["Dentysta 9:00"]);
  });

  it("write nothing over the account's limits, as typing doesn't", async () => {
    const { t, user, write, versions } = await setup();
    const hours = [entry("log", "2027-01-05", "hours", "7")];
    const stored = (n: number) =>
      env.DB.prepare(`UPDATE users SET stored = ? WHERE id = ?`).bind(n, user.id).run();

    await stored(STORED_LIMIT);
    expect(await write(hours)).toEqual({
      error: "Nothing was written: this account has no more room on the server. Tell the owner.",
    });
    await stored(0);
    const day = new Date(t.clock.now).toISOString().slice(0, 10);
    await env.DB.prepare(
      `INSERT INTO saves (user, day, versions) VALUES (?, ?, ?)
       ON CONFLICT (user, day) DO UPDATE SET versions = excluded.versions`,
    )
      .bind(user.id, day, DAILY_VERSIONS)
      .run();
    expect(await write(hours)).toEqual({
      error:
        "Nothing was written: the account has saved as much as it may today. Tell the owner to try again tomorrow.",
    });
    expect(await versions("log", "2027-01-05", "hours")).toEqual([]);

    t.clock.now += DAY;
    expect(await write(hours)).toMatchObject({ written: [{ value: "7", was: "" }] });
    expect(await versions("log", "2027-01-05", "hours")).toEqual(["7"]);
  });
});
