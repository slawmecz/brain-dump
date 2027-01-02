import * as v from "valibot";
import { daysInMonth, type Lang } from "./dates.ts";
import { FormulaError, compile, formulaNames } from "./formula.ts";

const Id = v.pipe(v.string(), v.regex(/^[a-z][a-z0-9_]{0,30}$/, "ids use a-z, 0-9 and _"));
const Label = v.pipe(v.string(), v.maxLength(60));

/** Characters a layout may take as JSON. Every saved version is kept for good. */
export const LAYOUT_LIMIT = 100_000;
/** The most tabs a notebook and columns a table can have. */
export const MOST_PAGES = 60;
export const MOST_FIELDS = 30;

// Lists have maximums far above what a notebook needs, so no list can grow without end.
const list = <T extends v.GenericSchema>(item: T, max: number) =>
  v.pipe(v.array(item), v.maxLength(max));

const Summary = v.strictObject({
  fn: v.picklist(["sum", "avg", "count", "min", "max", "ytd"]),
  per: v.optional(v.picklist(["days", "entries"])),
  round: v.optional(v.pipe(v.number(), v.minValue(0.01))),
  vs: v.optional(Id),
  unit: v.optional(v.pipe(v.string(), v.maxLength(10))),
  label: v.optional(v.pipe(v.string(), v.maxLength(20))),
});

const Field = v.strictObject({
  id: Id,
  label: Label,
  type: v.optional(v.picklist(["text", "number", "time", "mark", "date"])),
  width: v.optional(v.pipe(v.number(), v.minValue(1), v.maxValue(60))),
  formula: v.optional(v.pipe(v.string(), v.maxLength(200))),
  running: v.optional(v.boolean()),
  top: v.optional(list(Summary, 10)),
  bottom: v.optional(list(Summary, 10)),
});

const Group = v.strictObject({ id: Id, label: Label });

const Stat = v.strictObject({
  label: Label,
  fn: v.picklist(["days", "entries", "sum"]),
  parts: v.optional(list(list(Id, 30), 30)),
  at: v.optional(v.picklist(["top", "bottom"])),
});

const Total = v.strictObject({
  id: Id,
  label: Label,
  formula: v.pipe(v.string(), v.maxLength(200)),
  running: v.optional(v.boolean()),
});

const Title = v.pipe(v.string(), v.minLength(1), v.maxLength(40));

/** A day as a journal's lines are dated: 2027-01-01. */
const Day = v.pipe(
  v.string(),
  v.regex(/^\d{4}-\d{2}-\d{2}$/),
  v.check((day) => {
    const [year, month, date] = day.split("-").map(Number);
    return month >= 1 && month <= 12 && date >= 1 && date <= daysInMonth(year, month);
  }, "a day such as 2027-01-01"),
);

const base = {
  id: Id,
  title: Title,
  note: v.optional(v.pipe(v.string(), v.maxLength(500))),
};

const Fields = list(Field, MOST_FIELDS);
const Groups = list(Group, 100);

/** A journal's column: a line a day holds one of each, like hours and text. */
const JournalField = v.strictObject({
  id: Id,
  label: Label,
  type: v.picklist(["text", "number"]),
  unit: v.optional(v.pipe(v.string(), v.maxLength(10))),
  /** Shown for the month next to the journal's name. */
  total: v.optional(v.picklist(["sum", "avg"])),
});

const sectionShape = {
  title: Title,
  /**
   * "journal": a line a day, with its columns; "notes": entries, each a title and a text;
   * "quotes": entries of a text alone, each shown whole with the day it was written.
   */
  kind: v.picklist(["journal", "notes", "quotes"]),
  /** What an entry should hold, shown where a new one is added. */
  hint: v.optional(v.pipe(v.string(), v.maxLength(200))),
  fields: v.optional(list(JournalField, 4)),
};

const Section = v.strictObject({ id: Id, ...sectionShape, hidden: v.optional(v.literal(true)) });

/** A project template of the account's own, copied into each project made from it. */
const Template = v.strictObject({
  id: Id,
  title: Title,
  sections: v.pipe(list(v.strictObject(sectionShape), 12), v.minLength(1)),
});

const Page = v.variant("kind", [
  v.strictObject({ ...base, kind: v.literal("days"), fields: Fields }),
  v.strictObject({ ...base, kind: v.literal("months"), fields: Fields }),
  v.strictObject({
    ...base,
    kind: v.literal("items"),
    groups: v.optional(Groups),
    stats: v.optional(list(Stat, 30)),
    // Where the twelve months and the year stand: before the days (the first apps) or after.
    months: v.optional(v.picklist(["first", "last"])),
  }),
  v.strictObject({
    ...base,
    kind: v.literal("ledger"),
    groups: v.optional(Groups),
    fields: Fields,
    totals: v.optional(list(Total, 60)),
    chart: v.optional(Id),
  }),
  v.strictObject({
    ...base,
    kind: v.literal("list"),
    fields: Fields,
    groupBy: v.optional(Id),
    monthly: v.optional(v.boolean()),
    monthFields: v.optional(Fields),
  }),
  // The first tab of a notebook of projects: today and the to-do list.
  v.strictObject({ ...base, kind: v.literal("desk") }),
  // One page with sections. The note is the line under its title.
  v.strictObject({
    ...base,
    kind: v.literal("project"),
    hidden: v.optional(v.literal(true)),
    sections: v.pipe(list(Section, 12), v.minLength(1)),
    /** The Clockify project whose hours fill the journal's "hours" column. */
    clockify: v.optional(v.pipe(v.string(), v.regex(/^[A-Za-z0-9]{1,40}$/))),
    /** The first day: the journal shows no empty days before it, and Clockify fills none. */
    starts: v.optional(Day),
  }),
]);

const LayoutSchema = v.strictObject({
  v: v.literal(1),
  lang: v.picklist(["pl", "en"]),
  // How typed numbers are read, when not as in `lang`: the language they were typed in.
  numbers: v.optional(v.picklist(["pl", "en"])),
  fontSize: v.pipe(v.number(), v.minValue(16), v.maxValue(40)),
  pages: v.pipe(list(Page, MOST_PAGES), v.minLength(1)),
  templates: v.optional(list(Template, 12)),
});

export type Layout = v.InferOutput<typeof LayoutSchema>;
export type Page = Layout["pages"][number];
export type Field = v.InferOutput<typeof Field>;
export type Summary = v.InferOutput<typeof Summary>;
export type Stat = v.InferOutput<typeof Stat>;
export type Total = v.InferOutput<typeof Total>;
export type Group = v.InferOutput<typeof Group>;
export type Section = v.InferOutput<typeof Section>;
export type JournalField = v.InferOutput<typeof JournalField>;
export type Template = v.InferOutput<typeof Template>;
export type PageOf<K extends Page["kind"]> = Extract<Page, { kind: K }>;

/** Names a formula may use besides the page's own column ids. */
const CONTEXT: Record<"days" | "months" | "list", string[]> = {
  days: ["day", "days", "month", "year"],
  months: ["month", "year"],
  list: ["nr", "gap"],
};

/** A notebook of projects starts with its desk; one of tables never has one. */
export const hasDesk = (layout: Layout) => layout.pages[0].kind === "desk";

/**
 * The oldest app that can show the layout: the desk and projects came with the second, numbers
 * kept in the language they were typed in with the third, hours from Clockify with the fourth,
 * a project's first day with the fifth, a whole year's months after its days with the sixth,
 * sections of quotes with the seventh.
 */
export function appFor(layout: Layout): number {
  const sections = [
    ...layout.pages.flatMap((p) => (p.kind === "project" ? p.sections : [])),
    ...(layout.templates ?? []).flatMap((t) => t.sections),
  ];
  if (sections.some((s) => s.kind === "quotes")) return 7;
  if (layout.pages.some((p) => p.kind === "items" && p.months)) return 6;
  if (layout.pages.some((p) => p.kind === "project" && p.starts)) return 5;
  if (layout.pages.some((p) => p.kind === "project" && p.clockify)) return 4;
  return layout.numbers ? 3 : hasDesk(layout) ? 2 : 1;
}

/** How the notebook reads and writes numbers: "6.200" is 6200 in Polish and 6.2 in English. */
export const numbersOf = (layout: Layout): Lang => layout.numbers ?? layout.lang;

/**
 * `next`, reading numbers as `before` does, so a change of language leaves every number already
 * typed as it was. Switching back leaves no trace.
 */
export function keepNumbers(before: Layout, next: Layout): Layout {
  const { numbers: _, ...rest } = next;
  const numbers = numbersOf(before);
  return numbers === next.lang ? rest : { ...rest, numbers };
}

function duplicates(ids: string[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const id of ids) (seen.has(id) ? twice : seen).add(id);
  return [...twice];
}

function checkFormula(src: string, known: string[], where: string, errors: string[]) {
  try {
    const unknown = formulaNames(compile(src)).filter((name) => !known.includes(name));
    if (unknown.length) errors.push(`${where}: unknown name ${unknown.join(", ")}`);
  } catch (e) {
    if (e instanceof FormulaError) errors.push(`${where}: ${e.message}`);
    else throw e;
  }
}

function checkFields(fields: Field[], extra: string[], where: string, errors: string[]) {
  const ids = fields.map((f) => f.id);
  for (const id of duplicates(ids)) errors.push(`${where}: column id "${id}" is used twice`);
  for (const field of fields) {
    const at = `${where}, column "${field.id}"`;
    if (field.formula) checkFormula(field.formula, [...ids, ...extra], at, errors);
    for (const s of [...(field.top ?? []), ...(field.bottom ?? [])]) {
      const target = fields.find((f) => f.id === s.vs);
      if (s.vs && !target?.formula) errors.push(`${at}: "vs" must name a computed column`);
    }
  }
}

function checkPage(page: Page, errors: string[]) {
  const where = `page "${page.id}"`;
  switch (page.kind) {
    case "days":
    case "months":
      checkFields(page.fields, CONTEXT[page.kind], where, errors);
      break;
    case "items": {
      const groups = (page.groups ?? []).map((g) => g.id);
      for (const id of duplicates(groups)) errors.push(`${where}: group "${id}" is used twice`);
      for (const stat of page.stats ?? []) {
        for (const id of (stat.parts ?? []).flat()) {
          if (!groups.includes(id))
            errors.push(`${where}: stat "${stat.label}" names unknown group "${id}"`);
        }
      }
      break;
    }
    case "ledger": {
      checkFields(page.fields, [], where, errors);
      const ids = page.fields.map((f) => f.id);
      for (const total of page.totals ?? []) {
        checkFormula(total.formula, ids, `${where}, total "${total.id}"`, errors);
      }
      if (page.chart && !page.totals?.some((t) => t.id === page.chart)) {
        errors.push(`${where}: chart must name one of the totals`);
      }
      break;
    }
    case "list":
      checkFields(page.fields, CONTEXT.list, where, errors);
      if (page.groupBy && !page.fields.some((f) => f.id === page.groupBy)) {
        errors.push(`${where}: groupBy must name a column`);
      }
      if (page.monthFields) checkFields(page.monthFields, [], `${where} month fields`, errors);
      break;
    case "desk":
      break;
    case "project":
      for (const id of duplicates(page.sections.map((s) => s.id))) {
        errors.push(`${where}: section id "${id}" is used twice`);
      }
      checkSections(page.sections, where, errors);
      break;
  }
}

function checkSections(sections: Omit<Section, "id">[], where: string, errors: string[]) {
  if (sections.filter((s) => s.kind === "journal").length > 1) {
    errors.push(`${where}: a project has one journal at most`);
  }
  for (const section of sections) {
    const at = `${where}, section "${section.title}"`;
    const fields = section.fields ?? [];
    if (section.kind !== "journal" && section.fields) {
      errors.push(`${at}: only a journal has columns`);
    }
    if (section.kind === "journal" && !fields.length) {
      errors.push(`${at}: a journal needs one to four columns`);
    }
    for (const id of duplicates(fields.map((f) => f.id))) {
      errors.push(`${at}: column id "${id}" is used twice`);
    }
    for (const field of fields) {
      if (field.total && field.type !== "number") {
        errors.push(`${at}, column "${field.id}": only numbers have a total`);
      }
    }
  }
}

/** A notebook holds tables, or a desk and projects; templates belong to the second. */
function checkNotebook(layout: Layout, errors: string[]) {
  const desks = layout.pages.filter((p) => p.kind === "desk").length;
  const projects = layout.pages.filter((p) => p.kind === "project").length;
  if (!desks && !projects) {
    if (layout.templates) errors.push("templates belong to a notebook of projects");
    return;
  }
  if (desks + projects < layout.pages.length) {
    errors.push("a notebook holds tables, or a desk and projects, not both");
  }
  if (desks !== 1 || !hasDesk(layout)) errors.push("a notebook of projects starts with its desk");
  for (const id of duplicates((layout.templates ?? []).map((t) => t.id))) {
    errors.push(`template id "${id}" is used twice`);
  }
  for (const template of layout.templates ?? []) {
    checkSections(template.sections, `template "${template.id}"`, errors);
  }
}

export type Checked = { ok: true; layout: Layout } | { ok: false; errors: string[] };

export function checkLayout(input: unknown): Checked {
  const parsed = v.safeParse(LayoutSchema, input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.issues.map((issue) => {
        const path = issue.path?.map((p) => p.key).join(".");
        return path ? `${path}: ${issue.message}` : issue.message;
      }),
    };
  }
  const layout = parsed.output;
  const errors: string[] = [];
  const size = JSON.stringify(layout).length;
  if (size > LAYOUT_LIMIT) {
    errors.push(`the layout takes ${size} characters, more than ${LAYOUT_LIMIT}`);
  }
  for (const id of duplicates(layout.pages.map((p) => p.id))) {
    errors.push(`page id "${id}" is used twice`);
  }
  for (const page of layout.pages) checkPage(page, errors);
  checkNotebook(layout, errors);
  return errors.length ? { ok: false, errors } : { ok: true, layout };
}

/**
 * A part of a page that holds notes: the whole page, a column, or a section of a project. A
 * section's entries are the rows "<section>/<entry>"; the journal's lines are the dated rows.
 */
export interface Part {
  page: string;
  column?: string;
  section?: string;
  /** The column or section belongs to a project's journal. */
  journal?: true;
}

/** Whether a cell of the part's page is in the part. A ledger's columns are "2027-03:in". */
export function inPart(part: Part, row: string, col: string): boolean {
  if (part.journal && row.includes("/")) return false;
  if (part.column) return col === part.column || col.endsWith(`:${part.column}`);
  if (part.section && !part.journal) return row.startsWith(`${part.section}/`);
  return true;
}

const shown = (page: Page | undefined) =>
  page && !(page.kind === "project" && page.hidden) ? page : undefined;

/** The journal a project shows. Its lines are the page's dated rows, whatever its id. */
const journalOf = (page: PageOf<"project">) =>
  page.sections.find((s) => s.kind === "journal" && !s.hidden);

/**
 * The parts of `before` that `after` no longer shows. What was typed there stays stored; this
 * is what to look at before replacing a layout.
 */
export function hiddenParts(before: Layout, after: Layout): Part[] {
  // A column with a formula shows what it works out, not what was typed in it.
  const columns = (page: Page) =>
    [
      ...("fields" in page ? page.fields : []),
      ...(page.kind === "list" ? (page.monthFields ?? []) : []),
    ]
      .filter((f) => !f.formula)
      .map((f) => f.id);
  const out: Part[] = [];
  for (const page of before.pages) {
    if (!shown(page)) continue;
    const next = shown(after.pages.find((p) => p.id === page.id));
    if (next?.kind !== page.kind) {
      out.push({ page: page.id });
    } else if (page.kind === "list" && next.kind === "list" && !page.monthly !== !next.monthly) {
      // A list for each month shows only rows of a month, and a plain list only the others.
      out.push({ page: page.id });
    } else if (page.kind === "project" && next.kind === "project") {
      // Notes and quotes are both rows of entries, but a quote shows no title.
      for (const section of page.sections) {
        if (section.hidden || section.kind === "journal") continue;
        const now = next.sections.find((s) => s.id === section.id && !s.hidden);
        if (now?.kind !== section.kind) out.push({ page: page.id, section: section.id });
      }
      const was = journalOf(page);
      const is = journalOf(next);
      if (was && !is) out.push({ page: page.id, section: was.id, journal: true });
      else if (was && is) {
        const kept = new Set(is.fields?.map((f) => f.id));
        for (const field of was.fields ?? []) {
          if (!kept.has(field.id)) out.push({ page: page.id, column: field.id, journal: true });
        }
      }
    } else {
      const kept = new Set(columns(next));
      for (const id of new Set(columns(page))) {
        if (!kept.has(id)) out.push({ page: page.id, column: id });
      }
    }
  }
  return out;
}

export function starterLayout(lang: Lang): Layout {
  const pl = lang === "pl";
  return {
    v: 1,
    lang,
    fontSize: 20,
    pages: [
      {
        id: "log",
        kind: "days",
        title: pl ? "Dziennik" : "Log",
        fields: [
          { id: "hours", label: pl ? "Godz." : "Hours", type: "number", bottom: [{ fn: "sum" }] },
          { id: "note", label: pl ? "Notatka" : "Note", width: 24 },
        ],
      },
      {
        id: "notes",
        kind: "list",
        title: pl ? "Notatki" : "Notes",
        fields: [
          { id: "topic", label: pl ? "Temat" : "Topic", width: 16 },
          { id: "text", label: pl ? "Treść" : "Text", width: 40 },
        ],
      },
    ],
  };
}
