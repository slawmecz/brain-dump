import { describe, expect, it } from "vitest";
import { demoLayout } from "../../e2e/demo";
import {
  appFor,
  checkLayout,
  hasDesk,
  hiddenParts,
  inPart,
  keepNumbers,
  numbersOf,
  starterLayout,
  type Layout,
  type Page,
  type PageOf,
  type Part,
} from "./layout";

const withPage = (page: object): unknown => ({ v: 1, lang: "pl", fontSize: 20, pages: [page] });

describe("layout checks", () => {
  it("accepts the starter and demo layouts", () => {
    expect(checkLayout(starterLayout("pl")).ok).toBe(true);
    expect(checkLayout(starterLayout("en")).ok).toBe(true);
    expect(checkLayout(demoLayout)).toEqual({ ok: true, layout: demoLayout });
  });

  it("rejects unknown keys, so typos do not pass silently", () => {
    const result = checkLayout(
      withPage({ id: "a", kind: "days", title: "A", fields: [], colour: "red" }),
    );
    expect(result.ok).toBe(false);
  });

  it("explains broken formulas and unknown columns", () => {
    const result = checkLayout(
      withPage({
        id: "work",
        kind: "days",
        title: "Praca",
        fields: [
          { id: "hours", label: "Godz.", type: "number" },
          { id: "plan", label: "Plan", formula: "5 * dzien" },
          { id: "bad", label: "Zły", formula: "hours +" },
        ],
      }),
    );
    expect(result).toEqual({
      ok: false,
      errors: [
        'page "work", column "plan": unknown name dzien',
        'page "work", column "bad": Unexpected end of formula',
      ],
    });
  });

  it("checks references between parts of a page", () => {
    const result = checkLayout({
      v: 1,
      lang: "pl",
      fontSize: 20,
      pages: [
        {
          id: "x",
          kind: "days",
          title: "X",
          fields: [{ id: "h", label: "H", bottom: [{ fn: "sum", vs: "h" }] }],
        },
        {
          id: "x",
          kind: "items",
          title: "Y",
          stats: [{ label: "S", fn: "sum", parts: [["nope"]] }],
        },
        { id: "z", kind: "list", title: "Z", fields: [], groupBy: "cat" },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        'page id "x" is used twice',
        'page "x", column "h": "vs" must name a computed column',
        'page "x": stat "S" names unknown group "nope"',
        'page "z": groupBy must name a column',
      ]);
    }
  });

  it("refuses lists far longer than a notebook needs, and a layout over 100,000 characters", () => {
    const ledger = (totals: number) => ({
      v: 1,
      lang: "en",
      fontSize: 20,
      pages: [
        {
          id: "money",
          kind: "ledger",
          title: "Money",
          fields: [{ id: "amount", label: "Amount", type: "number" }],
          totals: Array.from({ length: totals }, (_, i) => ({
            id: `t${i}`,
            label: `Total ${i}`,
            formula: "amount",
          })),
        },
      ],
    });
    expect(checkLayout(ledger(60)).ok).toBe(true);
    expect(checkLayout(ledger(1000)).ok).toBe(false);

    const big = {
      v: 1,
      lang: "en",
      fontSize: 20,
      pages: Array.from({ length: 60 }, (_, p) => ({
        id: `p${p}`,
        kind: "list",
        title: `Page ${p}`,
        note: "n".repeat(500),
        fields: Array.from({ length: 30 }, (_, f) => ({ id: `f${f}`, label: "l".repeat(60) })),
      })),
    };
    const result = checkLayout(big);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        expect.stringMatching(/^the layout takes \d+ characters, more than 100000$/),
      ]);
    }
  });

  it("names a page id used three times once", () => {
    const page = { id: "x", kind: "list", title: "X", fields: [] };
    const result = checkLayout({ v: 1, lang: "en", fontSize: 20, pages: [page, page, page] });
    expect(result.ok ? [] : result.errors).toEqual(['page id "x" is used twice']);
  });

  it("keeps fonts readable", () => {
    const tiny: Layout = { ...starterLayout("pl"), fontSize: 12 };
    expect(checkLayout(tiny).ok).toBe(false);
  });

  it("refuses a notebook without tabs", () => {
    expect(checkLayout({ ...starterLayout("pl"), pages: [] }).ok).toBe(false);
  });

  it("names the pages and columns a new layout would hide", () => {
    const before = starterLayout("pl");
    const [log, notes] = before.pages as [PageOf<"days">, PageOf<"list">];
    const after: Layout = {
      ...before,
      pages: [
        { ...log, fields: log.fields.filter((f) => f.id !== "note") },
        { ...notes, kind: "days", fields: notes.fields },
        { id: "new", kind: "items", title: "Nowa" },
      ],
    };
    expect(hiddenParts(before, after)).toEqual([
      { page: "log", column: "note" },
      { page: "notes" },
    ]);
    expect(hiddenParts(before, before)).toEqual([]);
    expect(hiddenParts(after, before)).toEqual([{ page: "notes" }, { page: "new" }]);
  });

  it("counts a list made monthly, or a column given a formula, as hidden", () => {
    const before = starterLayout("pl");
    const change = (id: string, page: (p: Page) => Page): Layout => ({
      ...before,
      pages: before.pages.map((p) => (p.id === id ? page(p) : p)),
    });
    const monthly = change("notes", (p) => ({ ...p, monthly: true }) as Page);
    expect(hiddenParts(before, monthly)).toEqual([{ page: "notes" }]);
    expect(hiddenParts(monthly, before)).toEqual([{ page: "notes" }]);
    const computed = change("log", (p) => ({
      ...(p as PageOf<"days">),
      fields: (p as PageOf<"days">).fields.map((f) =>
        f.id === "note" ? { ...f, formula: "1" } : f,
      ),
    }));
    expect(hiddenParts(before, computed)).toEqual([{ page: "log", column: "note" }]);
    expect(hiddenParts(computed, before)).toEqual([]);
  });
});

const thesis: PageOf<"project"> = {
  id: "thesis",
  kind: "project",
  title: "Thesis",
  note: "Chapter 3 by March",
  sections: [
    {
      id: "log",
      title: "Log",
      kind: "journal",
      fields: [
        { id: "hours", label: "Hours", type: "number", unit: "h", total: "sum" },
        { id: "text", label: "What I did", type: "text" },
      ],
    },
    { id: "findings", title: "Findings", kind: "notes", hint: "What you found, and where" },
    { id: "ideas", title: "Ideas", kind: "notes" },
  ],
};

const desk: PageOf<"desk"> = { id: "desk", kind: "desk", title: "Today" };

const projects: Layout = {
  v: 1,
  lang: "en",
  fontSize: 20,
  pages: [desk, thesis],
  templates: [{ id: "reading", title: "Reading", sections: [{ title: "Papers", kind: "notes" }] }],
};

const errorsOf = (input: unknown) => {
  const result = checkLayout(input);
  return result.ok ? [] : result.errors;
};

describe("notebooks of projects", () => {
  it("accept a desk, projects and templates, and need the second app", () => {
    expect(checkLayout(projects)).toEqual({ ok: true, layout: projects });
    expect(errorsOf({ ...projects, pages: [desk] })).toEqual([]);
    expect(hasDesk(projects)).toBe(true);
    expect(appFor(projects)).toBe(2);
    expect(hasDesk(starterLayout("pl"))).toBe(false);
    expect(appFor(starterLayout("pl"))).toBe(1);
  });

  it("let a whole year put its twelve months after the days, which needs the sixth app", () => {
    const sport = { id: "sport", kind: "items" as const, title: "Sport" };
    const paper = starterLayout("pl");
    const year = (months: "first" | "last") => ({ ...paper, pages: [{ ...sport, months }] });
    expect(errorsOf(year("last"))).toEqual([]);
    expect(errorsOf(year("first"))).toEqual([]);
    expect(errorsOf(year("end" as "last"))).not.toEqual([]);
    expect(appFor(year("last"))).toBe(6);
    expect(appFor({ ...paper, pages: [sport] })).toBe(1);
  });

  it("take a project's first day only as a real day, which needs the fifth app", () => {
    const from = (starts: string) => ({ ...projects, pages: [desk, { ...thesis, starts }] });
    expect(errorsOf(from("2027-01-01"))).toEqual([]);
    expect(appFor(from("2027-01-01"))).toBe(5);
    for (const day of ["2027-02-29", "2027-13-01", "2027-01-00", "1.1.2027", "2027-1-1", ""]) {
      expect(errorsOf(from(day))).not.toEqual([]);
    }
  });

  it("take sections of quotes, without columns, which need the seventh app", () => {
    const quotes = { id: "quotes", title: "Quotes", kind: "quotes" as const };
    const life: PageOf<"project"> = {
      id: "life",
      kind: "project",
      title: "Life",
      sections: [quotes],
    };
    const notebook = { ...projects, pages: [desk, thesis, life] };
    expect(errorsOf(notebook)).toEqual([]);
    expect(appFor(notebook)).toBe(7);
    // Hidden, or only in a template, it still needs an app that knows it.
    const hidden = { ...life, hidden: true as const };
    expect(appFor({ ...projects, pages: [desk, thesis, hidden] })).toBe(7);
    const sayings = {
      id: "sayings",
      title: "Sayings",
      sections: [{ title: "Quotes", kind: "quotes" as const }],
    };
    expect(errorsOf({ ...projects, templates: [sayings] })).toEqual([]);
    expect(appFor({ ...projects, templates: [sayings] })).toBe(7);
    const columns = { ...quotes, fields: thesis.sections[0].fields };
    expect(errorsOf({ ...projects, pages: [desk, { ...life, sections: [columns] }] })).toEqual([
      'page "life", section "Quotes": only a journal has columns',
    ]);
  });

  it("keep tables and projects apart, with the desk first", () => {
    const table = starterLayout("en").pages[0];
    const notebook = (...pages: unknown[]) => errorsOf({ ...projects, pages });
    expect(notebook(desk, thesis, table)).toEqual([
      "a notebook holds tables, or a desk and projects, not both",
    ]);
    expect(notebook(thesis, desk)).toEqual(["a notebook of projects starts with its desk"]);
    expect(notebook(thesis)).toEqual(["a notebook of projects starts with its desk"]);
    expect(notebook(desk, { ...desk, id: "desk2" }, thesis)).toEqual([
      "a notebook of projects starts with its desk",
    ]);
    expect(notebook(table)).toEqual(["templates belong to a notebook of projects"]);
  });

  it("check the sections of projects and templates", () => {
    const [log, findings] = thesis.sections;
    const sections = (...list: unknown[]) =>
      errorsOf({ ...projects, pages: [desk, { ...thesis, sections: list }] });
    const { fields, ...bare } = log;
    expect(sections(log, { ...log, id: "diary" })).toEqual([
      'page "thesis": a project has one journal at most',
    ]);
    expect(sections(bare)).toEqual([
      'page "thesis", section "Log": a journal needs one to four columns',
    ]);
    expect(sections({ ...findings, fields })).toEqual([
      'page "thesis", section "Findings": only a journal has columns',
    ]);
    expect(sections(findings, findings)).toEqual([
      'page "thesis": section id "findings" is used twice',
    ]);
    expect(sections({ ...log, fields: [fields![0], fields![0]] })).toEqual([
      'page "thesis", section "Log": column id "hours" is used twice',
    ]);
    expect(sections({ ...log, fields: [{ ...fields![1], total: "sum" }] })).toEqual([
      'page "thesis", section "Log", column "text": only numbers have a total',
    ]);
    expect(sections()).not.toEqual([]);

    const reading = projects.templates![0];
    expect(errorsOf({ ...projects, templates: [reading, reading] })).toEqual([
      'template id "reading" is used twice',
    ]);
    // A template's sections get their ids when a project is made from it.
    expect(errorsOf({ ...projects, templates: [{ ...reading, sections: [log] }] })).not.toEqual([]);
    expect(
      errorsOf({
        ...projects,
        templates: [{ ...reading, sections: [{ title: "Log", kind: "journal" }] }],
      }),
    ).toEqual(['template "reading", section "Log": a journal needs one to four columns']);
  });

  it("name the projects, sections and journal columns a new layout would hide", () => {
    const [log, findings, ideas] = thesis.sections;
    const withThesis = (changes: Partial<PageOf<"project">>): Layout => ({
      ...projects,
      pages: [desk, { ...thesis, ...changes }],
    });
    expect(hiddenParts(projects, withThesis({ hidden: true }))).toEqual([{ page: "thesis" }]);
    expect(hiddenParts(withThesis({ hidden: true }), projects)).toEqual([]);
    expect(
      hiddenParts(projects, withThesis({ sections: [log, { ...findings, hidden: true }] })),
    ).toEqual([
      { page: "thesis", section: "findings" },
      { page: "thesis", section: "ideas" },
    ]);
    expect(hiddenParts(projects, withThesis({ sections: [findings, ideas] }))).toEqual([
      { page: "thesis", section: "log", journal: true },
    ]);
    // The journal's lines are the dated rows, so a journal under another id still shows them.
    const diary = { ...log, id: "diary", fields: [log.fields![0]] };
    expect(hiddenParts(projects, withThesis({ sections: [diary, findings, ideas] }))).toEqual([
      { page: "thesis", column: "text", journal: true },
    ]);
    // Quotes show no titles, so a section turned into quotes, or back, counts as hidden.
    const quotes = withThesis({ sections: [log, findings, { ...ideas, kind: "quotes" }] });
    const hiddenQuotes = withThesis({
      sections: [log, findings, { ...ideas, kind: "quotes", hidden: true }],
    });
    expect(hiddenParts(projects, quotes)).toEqual([{ page: "thesis", section: "ideas" }]);
    expect(hiddenParts(quotes, projects)).toEqual([{ page: "thesis", section: "ideas" }]);
    expect(hiddenParts(quotes, hiddenQuotes)).toEqual([{ page: "thesis", section: "ideas" }]);
    expect(hiddenParts(quotes, structuredClone(quotes))).toEqual([]);
  });

  it("tell which cells a hidden part holds", () => {
    const cells = [
      ["2027-01-05", "hours"],
      ["2027-01-05", "text"],
      ["findings/k3x9", "title"],
      ["ideas/a1b2", "text"],
    ];
    const holds = (part: Part) =>
      cells.filter(([row, col]) => inPart(part, row, col)).map((cell) => cell.join(" "));
    expect(holds({ page: "thesis" })).toHaveLength(4);
    expect(holds({ page: "thesis", section: "findings" })).toEqual(["findings/k3x9 title"]);
    expect(holds({ page: "thesis", section: "log", journal: true })).toEqual([
      "2027-01-05 hours",
      "2027-01-05 text",
    ]);
    expect(holds({ page: "thesis", column: "text", journal: true })).toEqual(["2027-01-05 text"]);
    // A money table keeps a column's amounts under their months.
    expect(inPart({ page: "bills", column: "out" }, "rent", "2027-03:out")).toBe(true);
    expect(inPart({ page: "bills", column: "out" }, "rent", "2027-03:in")).toBe(false);
  });
});

describe("the language", () => {
  const pl = starterLayout("pl");
  const english = { ...pl, lang: "en" as const };

  it("keeps numbers read in the language they were typed in", () => {
    const switched = keepNumbers(pl, english);
    expect(switched).toEqual({ ...english, numbers: "pl" });
    expect(numbersOf(switched)).toBe("pl");
    expect(checkLayout(switched)).toEqual({ ok: true, layout: switched });
    // Only the third app reads them so; an older one updates first.
    expect(appFor(switched)).toBe(3);
    expect(appFor({ ...projects, numbers: "pl" })).toBe(3);

    // Back in Polish nothing is left of the switch, and a second switch changes nothing more.
    expect(keepNumbers(switched, pl)).toEqual(pl);
    expect(keepNumbers(switched, { ...switched, fontSize: 24 })).toEqual({
      ...switched,
      fontSize: 24,
    });
    // A change that leaves the language as it is can't change how numbers are read either.
    expect(keepNumbers(pl, { ...pl, numbers: "en" })).toEqual(pl);
    expect(numbersOf(pl)).toBe("pl");
  });

  it("knows only the two languages for numbers", () => {
    expect(checkLayout({ ...pl, numbers: "de" }).ok).toBe(false);
  });
});
