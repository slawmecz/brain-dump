import { describe, expect, it } from "vitest";
import type { Layout } from "../core/layout";
import { buildExport, type ExportCell, type ExportData } from "./build";
import { parseCsv, unpack, xmlProblems, type Unpacked } from "./test-helpers";

const at = (day: number, hour = 8) => Date.UTC(2027, 0, day, hour, 30);

const cell = (page: string, row: string, col: string, value: string, time: number) => ({
  page,
  row,
  col,
  value,
  at: time,
});

const layout: Layout = {
  v: 1,
  lang: "pl",
  fontSize: 20,
  pages: [
    {
      id: "work",
      kind: "days",
      title: "Praca",
      fields: [
        { id: "hours", label: "Godz.", type: "number" },
        { id: "plan", label: "Plan", formula: "5 * day" },
        { id: "note", label: "Notatka" },
      ],
    },
    { id: "sport", kind: "items", title: "Sport", groups: [{ id: "gym", label: "Siłownia" }] },
    { id: "notes", kind: "list", title: "Notatki", fields: [{ id: "text", label: "Treść" }] },
  ],
};

// A backslash and an n next to a real line break, and more that is easy to lose on the way.
const tricky =
  "Linia 1\\nto nie nowa linia\nLinia 2\r\nLinia 3\rTab:\t\"cudzysłów\", 'apostrof'; " +
  "Zażółć gęślą jaźń 😀 dzwonek:\u0007 koniec";
const long = "Zażółć gęślą jaźń, ".repeat(6_000).slice(0, 100_000);

const cells: ExportCell[] = [
  cell("work", "2027-01-04", "hours", "4,5", at(4, 9)),
  cell("work", "2027-01-04", "plan", "99", at(4, 9)),
  cell("work", "2027-01-04", "note", tricky, at(4, 10)),
  cell("work", "2027-01-05", "removed", "kolumna, której już nie ma", at(5)),
  cell("work", "2027-01-06", "note", "", at(6)),
  cell("sport", "legs", "name", "Nogi", at(1)),
  cell("sport", "legs", "group", "gym", at(1)),
  cell("sport", "legs", "2027-01-03", "×", at(3)),
  cell("sport", "old", "name", "Stare", at(1)),
  cell("sport", "old", "hidden", "1", at(2)),
  cell("sport", "old", "2027-01-01", "×", at(1)),
  cell("notes", "r1", "text", long, at(2)),
  cell("notes", "r2", "text", "Dentysta 9:00", at(3)),
  cell("trips", "t1", "who", "Anna", at(1)),
  cell("trips", "t2", "who", "", at(2)),
];

const data: ExportData = {
  exportedAt: new Date(2027, 0, 5, 12).getTime(),
  account: { id: 7, email: "anna@example.com", name: "Anna Żółć-Łęcka" },
  layout,
  layoutVersion: 3,
  layouts: [
    { version: 2, at: at(1), layout: { ...layout, pages: [] } },
    { version: 3, at: at(2), layout },
  ],
  cells,
  history: [
    cell("work", "2027-01-04", "hours", "4,5", at(4, 9)),
    cell("notes", "r2", "text", "Dentysta 9:00", at(3)),
    cell("work", "2027-01-04", "hours", "4", at(4, 8)),
  ],
  historyComplete: false,
  log: [
    { ...cells[0], sent: true },
    { ...cells[12], sent: false },
  ],
};

// ignoreBOM keeps the BOM in the text, so that the test sees it.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function text(archive: Unpacked, name: string): string {
  const bytes = archive.files.get(name);
  if (!bytes) throw new Error(`${name} is not in the archive.`);
  return utf8.decode(bytes);
}

function csvOf(archive: Unpacked, name: string): string[][] {
  const content = text(archive, name);
  expect(content.startsWith("\uFEFF"), name).toBe(true);
  return parseCsv(content.slice(1));
}

const CELL_COLUMNS = ["page", "row", "col", "value", "changed"];

/** Every cell with something in it, as ukryte.csv lists them. */
const filledRows = (list: ExportCell[]) =>
  list
    .filter((c) => c.value !== "")
    .map((c) => [c.page, c.row, c.col, c.value, new Date(c.at).toISOString()]);

describe("buildExport", () => {
  const result = buildExport(data);
  const archive = unpack(result.bytes);

  it("names the file after the account and the day", () => {
    expect(result.name).toBe("notatki-anna-zolc-lecka-2027-01-05.zip");
    const name = (account: string) =>
      buildExport({
        ...data,
        account: { ...data.account, name: account },
        cells: [],
        history: [],
        log: [],
      }).name;
    expect(name("")).toBe("notatki-2027-01-05.zip");
    expect(name("😀")).toBe("notatki-2027-01-05.zip");
  });

  it("holds every file, dated when the export was made", () => {
    expect(archive.names).toEqual([
      "CZYTAJ.txt",
      "notes.json",
      "notatki.xlsx",
      "tabele/work.csv",
      "tabele/sport.csv",
      "tabele/sport-dni.csv",
      "tabele/notes.csv",
      "tabele/ukryte.csv",
      "historia.csv",
    ]);
    expect(archive.times.get("notes.json")).toEqual(new Date(2027, 0, 5, 12));
  });

  it("keeps everything in notes.json exactly as it was given", () => {
    const json = text(archive, "notes.json");
    expect(json.startsWith('{\n  "format": "notatki-export",\n  "version": 1,\n')).toBe(true);
    const notes = JSON.parse(json);
    expect(notes).toEqual({ format: "notatki-export", version: 1, ...data });
    expect(Object.keys(notes)).toEqual([
      "format",
      "version",
      "exportedAt",
      "account",
      "historyComplete",
      "layoutVersion",
      "layout",
      "layouts",
      "cells",
      "history",
      "log",
    ]);
    expect(notes.cells[2].value).toBe(tricky);
    expect(notes.cells[11].value).toHaveLength(100_000);
  });

  it("writes the tables as the app shows them", () => {
    expect(csvOf(archive, "tabele/work.csv")).toEqual([
      ["Data", "Godz.", "Plan", "Notatka"],
      ["2027-01-04", "4.5", "20", tricky],
    ]);
    expect(csvOf(archive, "tabele/sport-dni.csv")).toEqual([
      ["Data", "Grupa", "Pozycja", "Wpis"],
      ["2027-01-03", "Siłownia", "Nogi", "×"],
    ]);
    expect(csvOf(archive, "tabele/notes.csv")).toEqual([["Treść"], [long], ["Dentysta 9:00"]]);
    expect(csvOf(archive, "tabele/sport.csv")[1]).toEqual([
      "2027",
      "Siłownia",
      "Nogi",
      "1",
      ...Array(11).fill(""),
      "1",
    ]);
  });

  it("lists in ukryte.csv every note the tables don't show, and no cleared cell", () => {
    expect(csvOf(archive, "tabele/ukryte.csv")).toEqual([
      CELL_COLUMNS,
      ["sport", "old", "2027-01-01", "×", "2027-01-01T08:30:00.000Z"],
      ["sport", "old", "hidden", "1", "2027-01-02T08:30:00.000Z"],
      ["sport", "old", "name", "Stare", "2027-01-01T08:30:00.000Z"],
      ["trips", "t1", "who", "Anna", "2027-01-01T08:30:00.000Z"],
      ["work", "2027-01-04", "plan", "99", "2027-01-04T09:30:00.000Z"],
      ["work", "2027-01-05", "removed", "kolumna, której już nie ma", "2027-01-05T08:30:00.000Z"],
    ]);
  });

  it("lists the history from the oldest version", () => {
    expect(csvOf(archive, "historia.csv")).toEqual([
      CELL_COLUMNS,
      ["notes", "r2", "text", "Dentysta 9:00", "2027-01-03T08:30:00.000Z"],
      ["work", "2027-01-04", "hours", "4", "2027-01-04T08:30:00.000Z"],
      ["work", "2027-01-04", "hours", "4,5", "2027-01-04T09:30:00.000Z"],
    ]);
  });

  it("makes a workbook with a sheet for each table", () => {
    const book = unpack(archive.files.get("notatki.xlsx")!);
    for (const name of book.names) {
      expect(xmlProblems(text(book, name)), name).toEqual([]);
    }
    const workbook = text(book, "xl/workbook.xml");
    const names = [...workbook.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
    expect(names).toEqual(["Praca", "Sport", "Sport (dni)", "Notatki"]);
  });

  it("says in CZYTAJ.txt what the export holds, in Polish and then in English", () => {
    const readme = text(archive, "CZYTAJ.txt");
    expect(readme.startsWith("\uFEFF")).toBe(true);
    expect(readme.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(readme.indexOf("KOPIA WSZYSTKICH NOTATEK")).toBeLessThan(readme.indexOf("A COPY OF"));
    for (const line of [
      /To jest pełna kopia notatek z aplikacji Brain Dump\./,
      /Kopia z dnia:\s+05\.01\.2027, godz\. 12:00 \(czas tego komputera\)\r\n/,
      /Konto:\s+anna@example\.com\r\n/,
      /Zakładki:\s+3\r\n/,
      /Notatki:\s+13 \(wypełnione komórki\)\r\n/,
      /Wersje w historii:\s+3\r\n/,
      /Niewysłane zmiany:\s+1 /,
      /Historia nie jest pełna/,
      /tabele\/sport-dni\.csv\s+Sport \(dni\)\r\n/,
      /Jest ich: 6\. Nic nie zginęło\./,
      /najwyżej 32 767 znaków/,
      /This is a complete copy of the notes in the Brain Dump app\./,
      /Made:\s+2027-01-05, 12:00/,
      /Account:\s+anna@example\.com\r\n/,
      /There are 6\. Nothing was lost\./,
      /at most 32,767 characters/,
    ]) {
      expect(readme).toMatch(line);
    }
  });

  it("names the files in English for an English account, and says it in English first", () => {
    const english = buildExport({ ...data, layout: { ...layout, lang: "en" } });
    expect(english.name).toBe("notes-anna-zolc-lecka-2027-01-05.zip");
    const copy = unpack(english.bytes);
    expect(copy.names).toEqual([
      "README.txt",
      "notes.json",
      "notes.xlsx",
      "tables/work.csv",
      "tables/sport.csv",
      "tables/sport-days.csv",
      "tables/notes.csv",
      "tables/hidden.csv",
      "history.csv",
    ]);
    const readme = text(copy, "README.txt");
    expect(readme.indexOf("A COPY OF ALL NOTES")).toBeLessThan(
      readme.indexOf("KOPIA WSZYSTKICH NOTATEK"),
    );
    expect(readme).toMatch(/tables\/sport-days\.csv\s+Sport \(days\)\r\n/);
    expect(readme).toMatch(/Excel: otwórz plik notes\.xlsx\./);
    expect(readme).not.toMatch(/tabele\/|ukryte\.csv|historia\.csv|notatki\.xlsx|CZYTAJ/);
  });

  it("puts every note in hidden.csv and in one sheet when there is no layout", () => {
    const bare = unpack(buildExport({ ...data, layout: null, layouts: [] }).bytes);
    expect(bare.names).toEqual([
      "README.txt",
      "notes.json",
      "notes.xlsx",
      "tables/hidden.csv",
      "history.csv",
    ]);
    const hidden = csvOf(bare, "tables/hidden.csv");
    expect(hidden.slice(1)).toHaveLength(13);
    expect(hidden.slice(1)).toEqual(expect.arrayContaining(filledRows(cells)));
    expect(JSON.parse(text(bare, "notes.json")).layout).toBeNull();
    expect(text(bare, "README.txt")).toMatch(/No layout of tabs was saved/);

    const book = unpack(bare.files.get("notes.xlsx")!);
    const workbook = text(book, "xl/workbook.xml");
    expect([...workbook.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1])).toEqual(["Notes"]);
    const sheet = text(book, "xl/worksheets/sheet1.xml");
    expect(xmlProblems(sheet)).toEqual([]);
    expect(sheet.match(/<row /g)).toHaveLength(14);
  });

  it("keeps a layout it can't read in notes.json and every note in ukryte.csv", () => {
    const broken: Layout = {
      ...layout,
      pages: [
        {
          id: "work",
          kind: "days",
          title: "Praca",
          fields: [{ id: "plan", label: "Plan", formula: "5 * nieznane" }],
        },
      ],
    };
    const copy = unpack(buildExport({ ...data, layout: broken }).bytes);
    expect(copy.names).not.toContain("tabele/work.csv");
    expect(JSON.parse(text(copy, "notes.json")).layout).toEqual(broken);
    expect(csvOf(copy, "tabele/ukryte.csv").slice(1)).toEqual(
      expect.arrayContaining(filledRows(cells)),
    );
    expect(text(copy, "CZYTAJ.txt")).toMatch(/układu zakładek nie udało się odczytać/);
  });
});
