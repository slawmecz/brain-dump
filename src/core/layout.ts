import * as v from "valibot";
import type { Lang } from "./dates.ts";
import { FormulaError, compile, formulaNames } from "./formula.ts";

const Id = v.pipe(v.string(), v.regex(/^[a-z][a-z0-9_]{0,30}$/, "ids use a-z, 0-9 and _"));
const Label = v.pipe(v.string(), v.maxLength(60));

/** Characters a layout may take as JSON. Every saved version is kept for good. */
export const LAYOUT_LIMIT = 100_000;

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

const base = {
  id: Id,
  title: v.pipe(v.string(), v.minLength(1), v.maxLength(40)),
  note: v.optional(v.pipe(v.string(), v.maxLength(500))),
};

const Fields = list(Field, 30);
const Groups = list(Group, 100);

const Page = v.variant("kind", [
  v.strictObject({ ...base, kind: v.literal("days"), fields: Fields }),
  v.strictObject({ ...base, kind: v.literal("months"), fields: Fields }),
  v.strictObject({
    ...base,
    kind: v.literal("items"),
    groups: v.optional(Groups),
    stats: v.optional(list(Stat, 30)),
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
]);

const LayoutSchema = v.strictObject({
  v: v.literal(1),
  lang: v.picklist(["pl", "en"]),
  fontSize: v.pipe(v.number(), v.minValue(16), v.maxValue(40)),
  pages: v.pipe(list(Page, 60), v.minLength(1)),
});

export type Layout = v.InferOutput<typeof LayoutSchema>;
export type Page = Layout["pages"][number];
export type Field = v.InferOutput<typeof Field>;
export type Summary = v.InferOutput<typeof Summary>;
export type Stat = v.InferOutput<typeof Stat>;
export type Total = v.InferOutput<typeof Total>;
export type Group = v.InferOutput<typeof Group>;
export type PageOf<K extends Page["kind"]> = Extract<Page, { kind: K }>;

/** Names a formula may use besides the page's own column ids. */
const CONTEXT: Record<Page["kind"], string[]> = {
  days: ["day", "days", "month", "year"],
  months: ["month", "year"],
  items: [],
  ledger: [],
  list: ["nr", "gap"],
};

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
  return errors.length ? { ok: false, errors } : { ok: true, layout };
}

/**
 * Pages and columns of `before` that `after` no longer shows, as "page" or "page/column".
 * What was typed there stays stored; this is what to look at before replacing a layout.
 */
export function hiddenParts(before: Layout, after: Layout): string[] {
  const columns = (page: Page) =>
    [
      ...("fields" in page ? page.fields : []),
      ...(page.kind === "list" ? (page.monthFields ?? []) : []),
    ].map((f) => f.id);
  const out: string[] = [];
  for (const page of before.pages) {
    const next = after.pages.find((p) => p.id === page.id);
    if (next?.kind !== page.kind) {
      out.push(page.id);
      continue;
    }
    const kept = new Set(columns(next));
    for (const id of new Set(columns(page))) if (!kept.has(id)) out.push(`${page.id}/${id}`);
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
