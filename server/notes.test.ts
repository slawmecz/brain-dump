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

/** Projects: Sport, one whose hours Clockify fills, one of entries only and a hidden one. */
const projects: Layout = {
  v: 1,
  lang: "pl",
  fontSize: 20,
  pages: [
    { id: "desk", kind: "desk", title: "Biurko" },
    {
      id: "sport",
      kind: "project",
      title: "Sport",
      sections: [
        {
          id: "log",
          title: "Dziennik",
          kind: "journal",
          fields: [
            { id: "training", label: "Trening", type: "text" },
            { id: "run", label: "Bieg", type: "number", unit: "km", total: "sum" },
          ],
        },
        { id: "records", title: "Rekordy", kind: "notes" },
        { id: "plans", title: "Plany", kind: "notes", hidden: true },
      ],
    },
    {
      id: "thesis",
      kind: "project",
      title: "Doktorat",
      clockify: "c0ffee01",
      sections: [
        {
          id: "log",
          title: "Dziennik",
          kind: "journal",
          fields: [
            { id: "hours", label: "Godziny", type: "number" },
            { id: "text", label: "Notatka", type: "text" },
          ],
        },
      ],
    },
    {
      id: "books",
      kind: "project",
      title: "Książki",
      sections: [
        { id: "read", title: "Przeczytane", kind: "notes" },
        { id: "quotes", title: "Cytaty", kind: "quotes" },
      ],
    },
    {
      id: "garden",
      kind: "project",
      title: "Ogród",
      hidden: true,
      sections: [{ id: "ideas", title: "Pomysły", kind: "notes" }],
    },
  ],
};

/** What a notebook holds before the assistant writes: page, row, column, text. */
type Seed = [string, string, string, string][];

const tables: Seed = [
  ["log", "2027-01-04", "note", "Dentysta 9:00"],
  ["sport", "legs", "name", "Nogi"],
  ["sport", "legs", "group", "gym"],
  ["sport", "old", "name", "Stare"],
  ["sport", "old", "hidden", "1"],
  ["money", "rent", "name", "Czynsz"],
];

/** Milk was bought in December and is to buy again; the flowers stand on the list twice. */
const desk: Seed = [
  ["desk", "t1", "task", "Kupić mleko"],
  ["desk", "t1", "done", "2026-12-20"],
  ["desk", "t2", "task", "Kupić mleko"],
  ["desk", "t3", "task", "Oddać książki"],
  ["desk", "t4", "task", "Zapłacić rachunek"],
  ["desk", "t4", "done", "2026-12-28"],
  ["desk", "t5", "task", "Podlać kwiaty"],
  ["desk", "t6", "task", "Podlać kwiaty"],
];

async function setup(book = layout, seed = tables) {
  const t = testApp();
  const { browser, user } = await signUp(t);
  await browser.json("/layout", { base: 0, layout: book });
  const day = t.clock.now - DAY;
  const sync = (cursor: number, cells: object[] = []) =>
    browser.json<{
      cursor: number;
      cells: { page: string; row: string; col: string; value: string }[];
    }>("/sync", { app: 4, user: user.id, cursor, layoutVersion: 1, cells, now: t.clock.now });
  const { cursor } = await sync(
    0,
    seed.map(([page, row, col, value]) => ({ page, row, col, value, at: day })),
  );
  const write = (entries: Entry[], replace = false) =>
    writeNotes(env.DB, user.id, book, entries, replace, t.clock.now, "2027-01-05");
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

/** An entry with nothing wrong in it, in the notebook of projects. */
const good = entry("sport", "2027-01-06", "training", "nogi");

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
      shown: true,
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
      // Days and months of a year of fewer digits: no table shows them.
      [entry("log", "27-01-05", "hours", "7")],
      [entry("sport", "Nogi", "27-01-05", "×")],
      [entry("money", "Czynsz", "27-01:out", "1200")],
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

describe("notes written by the assistant in a notebook of projects", () => {
  it("are a line of a journal, a new entry in a section and new to-dos", async () => {
    const { write, cells } = await setup(projects, desk);
    const result = await write([
      entry("sport", "2027-01-05", "run", "5"),
      entry("sport", "2027-01-05", "training", "plecy"),
      entry("sport", "records/new1", "title", "Wyciskanie 80 kg"),
      entry("sport", "records/new1", "text", "Trzy powtórzenia"),
      entry("desk", "new1", "task", "Zadzwonić do hydraulika"),
      entry("desk", "new2", "task", "Oddać raport"),
    ]);
    if (!("written" in result)) throw new Error(result.error);
    const rows = result.written.map((w) => w.row);
    expect(rows.slice(0, 2)).toEqual(["2027-01-05", "2027-01-05"]);
    expect(rows[2]).toMatch(/^records\/[0-9a-z]{13}$/);
    expect(rows[3]).toBe(rows[2]);
    // The desk lists to-dos by their rows: the two stand in the order they were asked for.
    expect(rows[4] < rows[5]).toBe(true);
    expect(result.text).toBe(
      'Written: Sport · Dziennik · 5 stycznia 2027 · Bieg: "5"; ' +
        'Sport · Dziennik · 5 stycznia 2027 · Trening: "plecy"; ' +
        'Sport · Rekordy · Wyciskanie 80 kg · tytuł: "Wyciskanie 80 kg"; ' +
        'Sport · Rekordy · Wyciskanie 80 kg · tekst: "Trzy powtórzenia"; ' +
        'Biurko · Zadzwonić do hydraulika · treść: "Zadzwonić do hydraulika"; ' +
        'Biurko · Oddać raport · treść: "Oddać raport".',
    );
    // A new to-do is only its text: nothing ticks it off or lifts it.
    expect((await cells()).filter((c) => c.row === rows[4])).toEqual([
      { page: "desk", row: rows[4], col: "task", value: "Zadzwonić do hydraulika" },
    ]);
  });

  it("are a new quote too, a text alone, named by its words", async () => {
    const { write, cells } = await setup(projects, desk);
    const quote = "Nie ma tego złego, co by na dobre nie wyszło.";
    const result = await write([entry("books", "quotes/new1", "text", quote)]);
    if (!("written" in result)) throw new Error(result.error);
    expect(result.written).toEqual([
      {
        page: "books",
        row: expect.stringMatching(/^quotes\/[0-9a-z]{13}$/),
        col: "text",
        value: quote,
        was: "",
      },
    ]);
    expect(result.text).toBe(
      `Written: Książki · Cytaty · Nie ma tego złego, co by na… · tekst: "${quote}".`,
    );
    expect((await cells()).filter((c) => c.page === "books")).toEqual([
      { page: "books", row: result.written[0].row, col: "text", value: quote },
    ]);
  });

  it("find a to-do by its text, tick it off, and change one only with the owner's yes", async () => {
    const { write, cells, versions } = await setup(projects, desk);
    // The one still to do is meant, not the one ticked off in December.
    expect(await write([entry("desk", " kupić  mleko", "done", "2027-01-05")])).toEqual({
      written: [{ page: "desk", row: "t2", col: "done", value: "2027-01-05", was: "" }],
      text: 'Written: Biurko · Kupić mleko · zrobione: "2027-01-05".',
    });
    expect(await write([entry("desk", "Oddać książki", "now", "2027-01-05")])).toMatchObject({
      written: [{ row: "t3", col: "now", value: "2027-01-05", was: "" }],
    });

    const before = await cells();
    const longer = [entry("desk", "Oddać książki", "task", "Oddać książki do biblioteki")];
    const unticked = [entry("desk", "Zapłacić rachunek", "done", "")];
    expect(await write(longer)).toEqual({
      error:
        'Nothing was written. These cells already hold other text: Biurko · Oddać książki do biblioteki · treść: "Oddać książki". ' +
        "Tell the owner what is there and ask whether to replace it or add to it.",
      shown: true,
    });
    expect(await write(unticked)).toMatchObject({
      error: expect.stringContaining('Biurko · Zapłacić rachunek · zrobione: "2026-12-28"'),
    });
    expect(await cells()).toEqual(before);

    expect(await write(longer, true)).toMatchObject({
      written: [{ row: "t3", col: "task", was: "Oddać książki" }],
    });
    expect(await write(unticked, true)).toMatchObject({
      written: [{ row: "t4", col: "done", value: "", was: "2026-12-28" }],
    });
    expect(await versions("desk", "t3", "task")).toEqual([
      "Oddać książki",
      "Oddać książki do biblioteki",
    ]);
    expect(await versions("desk", "t4", "done")).toEqual(["2026-12-28", ""]);
  });

  it("write nothing where the projects and the desk have no place for it, and say why", async () => {
    const { write, cells } = await setup(projects, desk);
    const before = await cells();
    const wrong: [Entry, string][] = [
      [
        entry("sport", "2027-01-05", "mood", "dobry"),
        "The journal of Sport has no column mood. Its columns: training, run.",
      ],
      [
        entry("sport", "2027-02-30", "run", "5"),
        "2027-02-30 is not a day in the journal of Sport: its rows are dates, as 2027-01-04.",
      ],
      [
        entry("sport", "jutro", "run", "5"),
        "jutro is not a day in the journal of Sport: its rows are dates, as 2027-01-04.",
      ],
      [
        entry("sport", "27-01-04", "run", "5"),
        "27-01-04 is not a day in the journal of Sport: its rows are dates, as 2027-01-04.",
      ],
      [
        entry("sport", "2029-01-01", "run", "5"),
        "The journal of Sport takes days up to the end of 2028.",
      ],
      [
        entry("thesis", "2027-01-05", "hours", "3"),
        "The hours of Doktorat come from Clockify and can't be written.",
      ],
      [entry("books", "2027-01-05", "text", "Lem"), "Książki has no journal."],
      [
        entry("books", "quotes/new1", "title", "Solaris"),
        "A quote in Cytaty is a text alone, in the column text.",
      ],
      [entry("garden", "ideas/new1", "title", "Róże"), "Ogród is hidden: show it again first."],
      [
        entry("sport", "plans/new1", "title", "Maraton"),
        "Sport has no section of entries with the id plans. Its sections: records.",
      ],
      [
        entry("thesis", "found/new1", "title", "Wynik"),
        "Doktorat has no section of entries with the id found. It has none.",
      ],
      [
        entry("sport", "records/r1", "text", "81 kg"),
        "Entries already in Rekordy can't be changed; a new one is records/new1.",
      ],
      [
        entry("sport", "records/new1", "task", "Wyciskanie"),
        "An entry in Rekordy has a title and a text, not task.",
      ],
      [
        entry("desk", "new1", "note", "Kupić chleb"),
        "A to-do has the columns task, done and now, not note.",
      ],
      [
        entry("desk", "Oddać książki", "done", "tak"),
        "The column done of a to-do takes a date, as 2027-01-04, or nothing.",
      ],
      [
        entry("desk", "Oddać książki", "now", "27-01-04"),
        "The column now of a to-do takes a date, as 2027-01-04, or nothing.",
      ],
      [entry("desk", "2027-01/new1", "task", "Kupić chleb"), "A new to-do is new1, with no month."],
      [
        entry("desk", "new1", "done", "2027-01-05"),
        "A new to-do on Biurko needs its text: an entry in the column task.",
      ],
      [
        entry("desk", "Umyć okna", "done", "2027-01-05"),
        "No to-do on Biurko says Umyć okna. One is found by its whole text: ask the owner how it reads.",
      ],
      [
        entry("desk", "Podlać kwiaty", "done", "2027-01-05"),
        "More than one to-do on Biurko says Podlać kwiaty.",
      ],
    ];
    const said = [];
    // A good entry sent with the wrong one is not written either.
    for (const [bad] of wrong) said.push(await write([bad, good]));
    expect(said).toEqual(wrong.map(([, why]) => ({ error: `Nothing was written. ${why}` })));
    expect(await cells()).toEqual(before);

    // The last day the journal takes, and a day of years ago, which it shows when asked for.
    expect(
      await write([
        entry("sport", "2028-12-31", "run", "5"),
        entry("sport", "2019-06-01", "run", "8"),
      ]),
    ).toMatchObject({ written: [{ row: "2028-12-31" }, { row: "2019-06-01" }] });
  });
});
