import { describe, expect, it } from "vitest";
import { monthTable } from "../core/days";
import { itemMonths, itemsOf } from "../core/items";
import type { Layout, Page, PageOf } from "../core/layout";
import { listRows, monthFieldValues } from "../core/list";
import { newRowId, Sheet } from "../core/sheet";
import { pageTables, shownBy } from "./tables";

const today = { year: 2027, month: 3, day: 1 };

const layoutOf = (pages: Page[], lang: Layout["lang"] = "pl"): Layout => ({
  v: 1,
  lang,
  fontSize: 20,
  pages,
});

function sheetWith(page: string, cells: Record<string, Record<string, string>>): Sheet {
  const sheet = new Sheet();
  for (const [row, values] of Object.entries(cells)) {
    for (const [col, value] of Object.entries(values)) sheet.set(page, row, col, value);
  }
  return sheet;
}

const blanks = (n: number) => Array.from({ length: n }, () => "");

describe("tables", () => {
  it("lists the days with an entry, with the computed columns as the app shows them", () => {
    const work: PageOf<"days"> = {
      id: "work",
      kind: "days",
      title: "Praca",
      fields: [
        { id: "start", label: "Start", type: "time" },
        { id: "hours", label: "Godz.", type: "number", bottom: [{ fn: "sum" }] },
        { id: "total", label: "Narast.", formula: "hours", running: true },
        { id: "plan", label: "Plan", formula: "5 * day" },
        { id: "note", label: "Notatka" },
      ],
    };
    const sheet = sheetWith("work", {
      "2026-12-31": { note: "Koniec roku" },
      "2027-01-04": { start: "13:30", hours: "4" },
      "2027-01-05": { removed: "kolumna, której już nie ma" },
      "2027-01-08": { hours: "4,5" },
      "2027-01-12": { hours: "chory" },
      "2027-02-01": { note: "Dentysta 9:00" },
    });
    const [table] = pageTables(layoutOf([work]), sheet, today);
    expect(table).toMatchObject({ file: "work", name: "Praca", suffix: "", fallback: "work" });
    expect(table.header).toEqual(["Data", "Start", "Godz.", "Narast.", "Plan", "Notatka"]);
    expect(table.rows).toEqual([
      [{ year: 2026, month: 12, day: 31 }, "", "", "", 155, "Koniec roku"],
      [{ year: 2027, month: 1, day: 4 }, "13:30", 4, 4, 20, ""],
      [{ year: 2027, month: 1, day: 8 }, "", 4.5, 8.5, 40, ""],
      [{ year: 2027, month: 1, day: 12 }, "", "chory", "", 60, ""],
      [{ year: 2027, month: 2, day: 1 }, "", "", "", 5, "Dentysta 9:00"],
    ]);
    const shown = monthTable(work, sheet, 2027, 1, today, "pl").rows;
    expect(shown[7].values).toEqual(["", "4,5", "8,5", "40", ""]);
  });

  it("lists the months with an entry", () => {
    const weight: PageOf<"months"> = {
      id: "weight",
      kind: "months",
      title: "Waga",
      fields: [
        { id: "anna", label: "Anna", type: "number" },
        { id: "ewa", label: "Ewa", type: "number" },
        { id: "diff", label: "Różnica", formula: "anna - ewa" },
      ],
    };
    const sheet = sheetWith("weight", {
      "2026-12": { ewa: "57,2" },
      "2027-01": { anna: "61,5", ewa: "58" },
      "2027-03": { anna: "60" },
    });
    const [table] = pageTables(layoutOf([weight]), sheet, today);
    expect(table.header).toEqual(["Miesiąc", "Anna", "Ewa", "Różnica"]);
    expect(table.rows).toEqual([
      ["2026-12", "", 57.2, ""],
      ["2027-01", 61.5, 58, 3.5],
      ["2027-03", 60, "", ""],
    ]);
  });

  it("gives items a row a year with the months the app shows, and a table of their days", () => {
    const sport: PageOf<"items"> = {
      id: "sport",
      kind: "items",
      title: "Sport",
      groups: [
        { id: "cardio", label: "Wytrzymałość" },
        { id: "gym", label: "Siłownia" },
      ],
      stats: [{ label: "Dni", fn: "days", at: "top" }],
    };
    const sheet = sheetWith("sport", {
      run: {
        name: "Bieganie (km)",
        group: "cardio",
        "2026-12-30": "3",
        "2027-01-03": "5",
        "2027-01-10": "7,5",
      },
      pool: { name: "Basen", group: "cardio", "2027-02-01": "×" },
      legs: { name: "Nogi", group: "gym", "2027-01-03": "×" },
      old: { name: "Stare", hidden: "1", "2027-01-01": "×" },
    });
    const [byYear, byDay] = pageTables(layoutOf([sport]), sheet, today);
    expect(byYear.header).toEqual([
      "Rok",
      "Grupa",
      "Pozycja",
      ...["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"],
      "Razem",
    ]);
    expect(byYear.rows).toEqual([
      [2026, "Wytrzymałość", "Basen", ...blanks(13)],
      [2026, "Wytrzymałość", "Bieganie (km)", ...blanks(11), "1/3", "1/3"],
      [2026, "Siłownia", "Nogi", ...blanks(13)],
      [2027, "Wytrzymałość", "Basen", "", 1, ...blanks(10), 1],
      [2027, "Wytrzymałość", "Bieganie (km)", "2/12,5", ...blanks(11), "2/12,5"],
      [2027, "Siłownia", "Nogi", 1, ...blanks(11), 1],
    ]);
    const run = itemsOf(sport, sheet).find((item) => item.id === "run")!;
    expect(itemMonths(run, sheet.rows("sport").get("run")!, 2027, "pl").slice(0, 2)).toEqual([
      "2/12,5",
      "2/12,5",
    ]);

    expect(byDay).toMatchObject({ file: "sport-dni", name: "Sport", suffix: " (dni)" });
    expect(byDay.header).toEqual(["Data", "Grupa", "Pozycja", "Wpis"]);
    expect(byDay.rows).toEqual([
      [{ year: 2026, month: 12, day: 30 }, "Wytrzymałość", "Bieganie (km)", 3],
      [{ year: 2027, month: 1, day: 3 }, "Wytrzymałość", "Bieganie (km)", 5],
      [{ year: 2027, month: 1, day: 3 }, "Siłownia", "Nogi", "×"],
      [{ year: 2027, month: 1, day: 10 }, "Wytrzymałość", "Bieganie (km)", 7.5],
      [{ year: 2027, month: 2, day: 1 }, "Wytrzymałość", "Basen", "×"],
    ]);
  });

  it("gives a ledger a row an item and year, with every field of every month", () => {
    const budget: PageOf<"ledger"> = {
      id: "budget",
      kind: "ledger",
      title: "Budżet",
      fields: [
        { id: "in", label: "Wpływy", type: "number" },
        { id: "out", label: "Wydatki", type: "number" },
      ],
      totals: [{ id: "balance", label: "Bilans", formula: "in - out" }],
    };
    const sheet = sheetWith("budget", {
      pay: { name: "Pensja", "2027-01:in": "5.800", "2027-02:in": "5.800" },
      food: { name: "Jedzenie", "2027-01:out": "10+10+5", "2027-03:out": "brak paragonu" },
    });
    const [table] = pageTables(layoutOf([budget]), sheet, today);
    expect(table.header.slice(0, 6)).toEqual([
      "Rok",
      "Pozycja",
      "I Wpływy",
      "I Wydatki",
      "II Wpływy",
      "II Wydatki",
    ]);
    expect(table.header.slice(-3)).toEqual(["XII Wydatki", "Razem Wpływy", "Razem Wydatki"]);
    expect(table.rows).toEqual([
      [2027, "Jedzenie", "", 25, "", "", "", "brak paragonu", ...blanks(18), "", 25],
      [2027, "Pensja", 5800, "", 5800, "", ...blanks(20), 11600, ""],
    ]);
  });

  it("gives a list its rows in the order they were written, with nr and gap", () => {
    const trips: PageOf<"list"> = {
      id: "trips",
      kind: "list",
      title: "Wycieczki",
      groupBy: "who",
      fields: [
        { id: "date", label: "Data", type: "date" },
        { id: "after", label: "Po dniach", formula: "gap" },
        { id: "no", label: "Nr", formula: "nr" },
        { id: "who", label: "Uczestnik" },
        { id: "cost", label: "Koszt", type: "number" },
      ],
    };
    const [first, second, third] = [4, 9, 20].map((day) => newRowId(Date.UTC(2027, 0, day)));
    const sheet = sheetWith("trips", {
      [third]: { date: "14 II", who: "Ola", cost: "1 500,50" },
      [first]: { date: "4 I 2027", who: "Anna", cost: "5.800" },
      [second]: { who: "Ewa" },
    });
    const [table] = pageTables(layoutOf([trips]), sheet, today);
    expect(table.header).toEqual(["Data", "Po dniach", "Nr", "Uczestnik", "Koszt"]);
    expect(table.rows).toEqual([
      ["4 I 2027", "", 1, "Anna", 5800],
      ["", "", 2, "Ewa", ""],
      ["14 II", 41, 1, "Ola", 1500.5],
    ]);
    expect(listRows(trips, sheet, "pl")[2].values).toEqual(["14 II", "41", "1", "Ola", "1 500,50"]);
  });

  it("puts the month fields of a monthly list on a row before the month's rows", () => {
    const bills: PageOf<"list"> = {
      id: "bills",
      kind: "list",
      title: "Rachunki",
      monthly: true,
      fields: [
        { id: "what", label: "Opis" },
        { id: "amount", label: "Kwota", type: "number" },
      ],
      monthFields: [
        { id: "p", label: "Przychody", type: "number" },
        { id: "k", label: "Koszty", type: "number" },
        { id: "d", label: "Dochód", formula: "p - k" },
      ],
    };
    const sheet = sheetWith("bills", {
      "2027-02/b1": { what: "Woda", amount: "45" },
      "2027-01": { p: "5.000", k: "1.200" },
      "2027-01/a1": { what: "Prąd", amount: "180" },
      "2027-01/a2": { what: "Gaz", amount: "80,10" },
    });
    const [table] = pageTables(layoutOf([bills]), sheet, today);
    expect(table.header).toEqual(["Miesiąc", "Opis", "Kwota", "Przychody", "Koszty", "Dochód"]);
    expect(table.rows).toEqual([
      ["2027-01", "", "", 5000, 1200, 3800],
      ["2027-01", "Prąd", 180, "", "", ""],
      ["2027-01", "Gaz", 80.1, "", "", ""],
      ["2027-02", "Woda", 45, "", "", ""],
    ]);
    const shown = monthFieldValues(bills, sheet, "2027-01", "pl");
    expect(shown.map((text) => text.replace(/\s/g, " "))).toEqual(["5.000", "1.200", "3 800"]);
  });

  it("reads numbers and names columns in the language of the layout", () => {
    const page: PageOf<"days"> = {
      id: "log",
      kind: "days",
      title: "Log",
      fields: [
        { id: "km", label: "Km", type: "number" },
        { id: "km2", label: "km" },
        { id: "blank", label: " " },
      ],
    };
    const sheet = sheetWith("log", { "2027-01-04": { km: "5,800", km2: "5,800", blank: "x" } });
    const [table] = pageTables(layoutOf([page], "en"), sheet, today);
    expect(table.header).toEqual(["Date", "Km", "km (2)", "blank"]);
    expect(table.rows).toEqual([[{ year: 2027, month: 1, day: 4 }, 5800, "5,800", "x"]]);
    // Typed in Polish, then switched to English: the numbers are read as they were typed.
    const switched = { ...layoutOf([page], "en"), numbers: "pl" as const };
    const [kept] = pageTables(switched, sheet, today);
    expect(kept.header).toEqual(["Date", "Km", "km (2)", "blank"]);
    expect(kept.rows).toEqual([[{ year: 2027, month: 1, day: 4 }, 5.8, "5,800", "x"]]);
  });

  it("keeps long numbers as text and gives a tab with a taken name another file", () => {
    const page: PageOf<"list"> = {
      id: "ukryte",
      kind: "list",
      title: "Konta",
      fields: [{ id: "account", label: "Numer", type: "number" }],
    };
    const sheet = sheetWith("ukryte", {
      a: { account: "61 1090 1014 0000 0712 1981 2874" },
      b: { account: "0,1+0,2" },
    });
    const [table] = pageTables(layoutOf([page]), sheet, today);
    expect(table.file).toBe("ukryte-zakladka");
    expect(table.rows).toEqual([["61 1090 1014 0000 0712 1981 2874"], [0.3]]);
    const english = layoutOf([{ ...page, id: "hidden" }], "en");
    expect(pageTables(english, sheetWith("hidden", {}), today)[0].file).toBe("hidden-tab");
  });

  it("gives a project a table for its journal and one for each section of entries", () => {
    const thesis: PageOf<"project"> = {
      id: "thesis",
      kind: "project",
      title: "Teza",
      sections: [
        {
          id: "journal",
          title: "Dziennik",
          kind: "journal",
          fields: [
            { id: "hours", label: "Godziny", type: "number", unit: "h", total: "sum" },
            { id: "text", label: "Notatka", type: "text" },
            { id: "run", label: "Bieg", type: "number", unit: "km", total: "sum" },
          ],
        },
        { id: "found", title: "Wyniki", kind: "notes" },
        { id: "old", title: "Stare", kind: "notes", hidden: true },
        { id: "ideas", title: "Pomysły", kind: "notes" },
      ],
    };
    const monday = newRowId(Date.UTC(2027, 0, 4, 9));
    const tuesday = newRowId(Date.UTC(2027, 0, 5, 9));
    const sheet = sheetWith("thesis", {
      "2027-01-05": { hours: "3,5", text: "Ablation", run: "10 km" },
      "2027-01-04": { hours: "6 h", run: "5K slow pace", gone: "kolumna, której już nie ma" },
      "2027-01-03": { run: "run 5K" },
      "2027-01-06": { gone: "tylko usunięta kolumna" },
      [`found/${tuesday}`]: { title: "Loader bug", text: "https://example.org/runs/41" },
      [`found/${monday}`]: { title: "Opacity reset" },
      "found/a1": { title: "Bez daty" },
      [`old/${monday}`]: { title: "Ukryty wpis" },
      [`ideas/${monday}`]: { text: "Bez tytułu" },
      [`ideas/${tuesday}`]: { other: "nie tytuł i nie treść" },
    });
    const desk = { id: "desk", kind: "desk", title: "Biurko" } as const;
    const tables = pageTables(layoutOf([desk, thesis]), sheet, today);
    expect(tables.map((t) => [t.file, t.name + t.suffix, t.fallback])).toEqual([
      ["desk", "Biurko", "desk"],
      ["thesis-journal", "Teza (Dziennik)", "thesis"],
      ["thesis-found", "Teza (Wyniki)", "thesis"],
      ["thesis-ideas", "Teza (Pomysły)", "thesis"],
    ]);
    const [, journal, found, ideas] = tables;
    // Words after a number keep a column of their own; "run 5K" can't be read, so it is text.
    expect(journal.header).toEqual([
      "Data",
      "Godziny (h)",
      "Notatka",
      "Bieg (km)",
      "Bieg (jak wpisano)",
    ]);
    expect(journal.rows).toEqual([
      [{ year: 2027, month: 1, day: 3 }, "", "", "run 5K", "run 5K"],
      [{ year: 2027, month: 1, day: 4 }, 6, "", 5, "5K slow pace"],
      [{ year: 2027, month: 1, day: 5 }, 3.5, "Ablation", 10, "10 km"],
    ]);
    expect(found.header).toEqual(["Data", "Tytuł", "Treść"]);
    expect(found.rows).toEqual([
      [{ year: 2027, month: 1, day: 4 }, "Opacity reset", ""],
      [{ year: 2027, month: 1, day: 5 }, "Loader bug", "https://example.org/runs/41"],
      ["", "Bez daty", ""],
    ]);
    expect(ideas.rows).toEqual([[{ year: 2027, month: 1, day: 4 }, "", "Bez tytułu"]]);

    const hidden = layoutOf([desk, { ...thesis, hidden: true }], "en");
    expect(pageTables(hidden, sheet, today).map((t) => t.file)).toEqual(["desk"]);
    const english = pageTables(layoutOf([desk, thesis], "en"), sheet, today);
    expect(english[2].header).toEqual(["Date", "Title", "Text"]);
  });

  it("gives a section of quotes a table of the day each was written and the quote", () => {
    const life: PageOf<"project"> = {
      id: "life",
      kind: "project",
      title: "Na co dzień",
      sections: [{ id: "quotes", title: "Cytaty", kind: "quotes" }],
    };
    const monday = newRowId(Date.UTC(2027, 0, 4, 9));
    const tuesday = newRowId(Date.UTC(2027, 0, 5, 9));
    const sheet = sheetWith("life", {
      [`quotes/${tuesday}`]: { text: "Carpe diem." },
      [`quotes/${monday}`]: { text: "Festina lente,\nmówili Rzymianie." },
      [`quotes/${newRowId(Date.UTC(2027, 0, 6, 9))}`]: { title: "nie cytat" },
    });
    const desk = { id: "desk", kind: "desk", title: "Biurko" } as const;
    const [, quotes] = pageTables(layoutOf([desk, life]), sheet, today);
    expect([quotes.file, quotes.name + quotes.suffix]).toEqual([
      "life-quotes",
      "Na co dzień (Cytaty)",
    ]);
    expect(quotes.header).toEqual(["Data", "Cytat"]);
    expect(quotes.rows).toEqual([
      [{ year: 2027, month: 1, day: 4 }, "Festina lente,\nmówili Rzymianie."],
      [{ year: 2027, month: 1, day: 5 }, "Carpe diem."],
    ]);
    const english = pageTables(layoutOf([desk, life], "en"), sheet, today);
    expect(english[1].header).toEqual(["Date", "Quote"]);
    // A title is no part of a quote: it goes to the list of what the tables don't show.
    const shown = shownBy(layoutOf([desk, life]), sheet);
    expect(shown({ page: "life", row: `quotes/${monday}`, col: "text", value: "x" })).toBe(true);
    expect(shown({ page: "life", row: `quotes/${monday}`, col: "title", value: "x" })).toBe(false);
  });

  it("tells which stored cells the tables show", () => {
    const layout = layoutOf([
      {
        id: "work",
        kind: "days",
        title: "Praca",
        fields: [
          { id: "hours", label: "Godz.", type: "number" },
          { id: "plan", label: "Plan", formula: "5 * day" },
        ],
      },
      { id: "weight", kind: "months", title: "Waga", fields: [{ id: "anna", label: "Anna" }] },
      { id: "sport", kind: "items", title: "Sport", groups: [{ id: "gym", label: "Siłownia" }] },
      {
        id: "budget",
        kind: "ledger",
        title: "Budżet",
        fields: [{ id: "in", label: "Wpływy", type: "number" }],
      },
      { id: "notes", kind: "list", title: "Notatki", fields: [{ id: "text", label: "Treść" }] },
      {
        id: "bills",
        kind: "list",
        title: "Rachunki",
        monthly: true,
        fields: [{ id: "what", label: "Opis" }],
        monthFields: [
          { id: "p", label: "P", type: "number" },
          { id: "d", label: "D", formula: "p" },
        ],
      },
    ]);
    const sheet = new Sheet();
    sheet.set("sport", "old", "hidden", "1");
    const shown = shownBy(layout, sheet);
    const cases: [string, string, string, string, boolean][] = [
      ["work", "2027-01-04", "hours", "4", true],
      ["work", "2027-01-04", "plan", "20", false],
      ["work", "2027-01-04", "gone", "x", false],
      ["work", "2027-02-30", "hours", "4", false],
      ["work", "2027-1-04", "hours", "4", false],
      ["work", "0027-01-04", "hours", "4", false],
      ["weight", "2027-01", "anna", "60", true],
      ["weight", "2027-13", "anna", "60", false],
      ["weight", "2027-01-04", "anna", "60", false],
      ["sport", "run", "name", "Bieganie", true],
      ["sport", "run", "group", "gym", true],
      ["sport", "run", "group", "gone", false],
      ["sport", "run", "show", "sum", true],
      ["sport", "run", "2027-01-04", "×", true],
      ["sport", "run", "2027-13-01", "×", false],
      ["sport", "old", "name", "Stare", false],
      ["sport", "old", "hidden", "1", false],
      ["budget", "pay", "name", "Pensja", true],
      ["budget", "pay", "2027-01:in", "100", true],
      ["budget", "pay", "2027-01:out", "100", false],
      ["budget", "pay", "2027-01-04", "100", false],
      ["budget", "pay", "show", "sum", false],
      ["notes", "abc", "text", "Dentysta 9:00", true],
      ["notes", "2027-01/abc", "text", "x", false],
      ["bills", "2027-01/abc", "what", "Prąd", true],
      ["bills", "2027-01", "p", "5000", true],
      ["bills", "2027-01", "d", "5000", false],
      ["bills", "abc", "what", "Prąd", false],
      ["removed", "x", "y", "z", false],
    ];
    for (const [page, row, col, value, expected] of cases) {
      expect(shown({ page, row, col, value }), `${page} ${row} ${col}`).toBe(expected);
    }
  });

  it("shows a project's journal columns and its entries, and nothing hidden", () => {
    const layout = layoutOf([
      { id: "desk", kind: "desk", title: "Biurko" },
      {
        id: "thesis",
        kind: "project",
        title: "Teza",
        sections: [
          {
            id: "journal",
            title: "Dziennik",
            kind: "journal",
            fields: [{ id: "hours", label: "Godziny", type: "number" }],
          },
          { id: "found", title: "Wyniki", kind: "notes" },
          { id: "old", title: "Stare", kind: "notes", hidden: true },
        ],
      },
      {
        id: "past",
        kind: "project",
        title: "Dawny",
        hidden: true,
        sections: [{ id: "notes", title: "Notatki", kind: "notes" }],
      },
    ]);
    const shown = shownBy(layout, new Sheet());
    const cases: [string, string, string, boolean][] = [
      ["thesis", "2027-01-04", "hours", true],
      ["thesis", "2027-01-04", "text", false],
      ["thesis", "2027-02-30", "hours", false],
      ["thesis", "found/0abc", "title", true],
      ["thesis", "found/0abc", "text", true],
      ["thesis", "found/0abc", "other", false],
      ["thesis", "found", "title", false],
      ["thesis", "old/0abc", "title", false],
      ["thesis", "journal/0abc", "title", false],
      ["past", "notes/0abc", "title", false],
      ["past", "2027-01-04", "hours", false],
      ["desk", "0abc", "task", false],
    ];
    for (const [page, row, col, expected] of cases) {
      expect(shown({ page, row, col, value: "x" }), `${page} ${row} ${col}`).toBe(expected);
    }
  });

  it("gives the desk a table of its tasks, and none to a task whose text was cleared", () => {
    const [read, ask, run, cleared] = [20, 21, 22, 23].map((day) =>
      newRowId(new Date(2026, 11, day, 9).getTime()),
    );
    const sheet = sheetWith("desk", {
      [ask]: { task: "Ask about GPU hours", now: "2026-12-29" },
      [read]: { task: "Read the aliasing paper", done: "2026-12-21" },
      [run]: { task: "Run the ablation" },
      [cleared]: { done: "2026-12-24" },
      // Not made by the app: no day it was added, and a word where a day should be.
      a1: { task: "Typed by hand", done: "wczoraj" },
    });
    const layout = layoutOf([{ id: "desk", kind: "desk", title: "Biurko" }]);
    const [table] = pageTables(layout, sheet, today);
    expect(table).toMatchObject({ file: "desk", name: "Biurko", suffix: "" });
    expect(table.header).toEqual(["Zadanie", "Dodane", "Teraz", "Zrobione"]);
    const day = (n: number) => ({ year: 2026, month: 12, day: n });
    expect(table.rows).toEqual([
      ["Read the aliasing paper", day(20), "", day(21)],
      ["Ask about GPU hours", day(21), day(29), ""],
      ["Run the ablation", day(22), "", ""],
      ["Typed by hand", "", "", "wczoraj"],
    ]);
    expect(pageTables({ ...layout, lang: "en" }, sheet, today)[0].header).toEqual([
      "Task",
      "Added",
      "Now",
      "Done",
    ]);

    const shown = shownBy(layout, sheet);
    expect(shown({ page: "desk", row: read, col: "done", value: "2026-12-21" })).toBe(true);
    expect(shown({ page: "desk", row: ask, col: "now", value: "2026-12-29" })).toBe(true);
    expect(shown({ page: "desk", row: cleared, col: "done", value: "2026-12-24" })).toBe(false);
    expect(shown({ page: "desk", row: read, col: "other", value: "x" })).toBe(false);
  });
});
