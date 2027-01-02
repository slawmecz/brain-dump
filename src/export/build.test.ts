import { describe, expect, it } from "vitest";
import type { Layout, PageOf } from "../core/layout";
import { newRowId } from "../core/sheet";
import { builtInTemplates, projectFrom } from "../core/starters";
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

describe("an export of a notebook of projects", () => {
  // A project of every built-in template, and a marker in every place one can type in it.
  const projects = builtInTemplates("pl").map((template, i) => projectFrom(template, `p${i}`));
  const desk = { id: "desk", kind: "desk", title: "Biurko" } as const;
  const notebook: Layout = { v: 1, lang: "pl", fontSize: 20, pages: [desk, ...projects] };
  const marked: ExportCell[] = [];
  for (const project of projects) {
    for (const section of project.sections) {
      for (const field of section.fields ?? []) {
        const n = marked.length + 1;
        // Words after a number too: the table must keep them as well as the number.
        const value = field.type === "number" ? `${n}K MARK-${n}` : `MARK-${n}`;
        marked.push(cell(project.id, "2027-01-04", field.id, value, at(4)));
      }
      if (section.kind === "notes") {
        const row = `${section.id}/${newRowId(at(4))}`;
        marked.push(cell(project.id, row, "title", `MARK-${marked.length + 1}`, at(4)));
        marked.push(cell(project.id, row, "text", `MARK-${marked.length + 1}`, at(4)));
      }
      if (section.kind === "quotes") {
        const row = `${section.id}/${newRowId(at(4))}`;
        marked.push(cell(project.id, row, "text", `MARK-${marked.length + 1}`, at(4)));
      }
    }
  }
  // Tasks on the desk: one to do, one in NOW, one done.
  for (const col of ["", "now", "done"]) {
    const row = newRowId(at(4));
    marked.push(cell(desk.id, row, "task", `MARK-${marked.length + 1}`, at(4)));
    if (col) marked.push(cell(desk.id, row, col, "2027-01-05", at(5)));
  }
  const exported = (layout: Layout, cells = marked) =>
    unpack(
      buildExport({
        ...data,
        layout,
        layouts: [{ version: 1, layout }],
        cells,
        history: [],
        log: [],
      }).bytes,
    );
  const tablesOf = (copy: Unpacked) =>
    new Set(
      copy.names
        .filter((name) => name.startsWith("tabele/") && name !== "tabele/ukryte.csv")
        .flatMap((name) => csvOf(copy, name).flat()),
    );

  it("puts every note in a table and none in ukryte.csv", () => {
    const copy = exported(notebook);
    const inTables = tablesOf(copy);
    for (const c of marked) expect(inTables.has(c.value), `${c.page} ${c.row} ${c.col}`).toBe(true);
    expect(csvOf(copy, "tabele/ukryte.csv")).toEqual([CELL_COLUMNS]);

    const book = unpack(copy.files.get("notatki.xlsx")!);
    const workbook = text(book, "xl/workbook.xml");
    expect([...workbook.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1])).toEqual([
      "Biurko",
      "Badania (Dziennik)",
      "Badania (Wyniki)",
      "Badania (Literatura)",
      "Badania (Zrozumienie)",
      "Badania (Pomysły)",
      "Sport (Dziennik)",
      "Sport (Rekordy)",
      "Projekt (Dziennik)",
      "Projekt (Notatki)",
      "Cytaty (Cytaty)",
    ]);
    expect(text(copy, "CZYTAJ.txt")).toContain("Dziennik projektu ma wiersz na dzień");
    expect(text(copy, "CZYTAJ.txt")).toContain("Pierwsza zakładka ma wiersz na zadanie");
    expect(text(copy, "CZYTAJ.txt")).not.toContain("W tabeli z pozycjami");
  });

  it("keeps the notes of a hidden section, project or column in ukryte.csv", () => {
    const [research, sport, blank, quotes] = projects;
    const hide = (page: PageOf<"project">, id: string) => ({
      ...page,
      sections: page.sections.map((s) => (s.id === id ? { ...s, hidden: true as const } : s)),
    });
    const fewer = {
      ...sport,
      sections: sport.sections.map((s) =>
        s.kind === "journal" ? { ...s, fields: s.fields!.filter((f) => f.id !== "weight") } : s,
      ),
    };
    // A task whose text was cleared: its other cells are in no row of the desk's table.
    const cleared = cell(desk.id, newRowId(at(5)), "done", "MARK-cleared", at(5));
    const cells = [...marked, cleared];
    const copy = exported(
      {
        ...notebook,
        pages: [desk, hide(research, "literatura"), fewer, { ...blank, hidden: true }, quotes],
      },
      cells,
    );
    const away = cells.filter(
      (c) =>
        c === cleared ||
        c.page === blank.id ||
        (c.page === research.id && c.row.startsWith("literatura/")) ||
        (c.page === sport.id && c.col === "weight"),
    );
    expect(away).toHaveLength(2 + 1 + 4 + 1);
    expect(csvOf(copy, "tabele/ukryte.csv").slice(1)).toEqual(
      expect.arrayContaining(filledRows(away)),
    );
    expect(csvOf(copy, "tabele/ukryte.csv")).toHaveLength(1 + away.length);
    const inTables = tablesOf(copy);
    for (const c of cells) {
      expect(inTables.has(c.value), `${c.page} ${c.row} ${c.col}`).toBe(!away.includes(c));
    }
  });
});
