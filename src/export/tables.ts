import {
  compareMonths,
  dayKey,
  daysInMonth,
  monthKey,
  ROMAN,
  type Lang,
  type YearMonth,
} from "../core/dates.ts";
import { monthTable, type Day } from "../core/days.ts";
import { itemMonths, itemsOf, type Item } from "../core/items.ts";
import {
  numbersOf,
  type Field,
  type Group,
  type JournalField,
  type Layout,
  type Page,
  type PageOf,
  type Section,
} from "../core/layout.ts";
import { itemYear, ledgerCol } from "../core/ledger.ts";
import { listRows, monthFieldValues } from "../core/list.ts";
import { monthsTable } from "../core/months.ts";
import { entriesOf, rowTime } from "../core/project.ts";
import type { Sheet } from "../core/sheet.ts";
import { parseNumber } from "../core/values.ts";
import { NAMES } from "./names.ts";
import type { Value } from "./xlsx.ts";

/** One table of a tab, as the app shows it: data rows only, no summaries. */
export interface Table {
  /** The CSV file in the tables folder, without ".csv". */
  file: string;
  /** The tab title, and what tells this table apart when a tab has two. */
  name: string;
  suffix: string;
  /** The page id, for a title with nothing in it that Excel allows. */
  fallback: string;
  header: string[];
  rows: Value[][];
}

const WORDS = {
  pl: {
    date: "Data",
    month: "Miesiąc",
    year: "Rok",
    group: "Grupa",
    item: "Pozycja",
    total: "Razem",
    entry: "Wpis",
    title: "Tytuł",
    text: "Treść",
    quote: "Cytat",
    typed: "jak wpisano",
    task: "Zadanie",
    added: "Dodane",
    now: "Teraz",
    done: "Zrobione",
  },
  en: {
    date: "Date",
    month: "Month",
    year: "Year",
    group: "Group",
    item: "Item",
    total: "Total",
    entry: "Entry",
    title: "Title",
    text: "Text",
    quote: "Quote",
    typed: "as typed",
    task: "Task",
    added: "Added",
    now: "Now",
    done: "Done",
  },
};

type Words = (typeof WORDS)[Lang];

/**
 * The day a row or column key stands for, if the app would show a cell of that key there: its
 * tables show years of four digits.
 */
export function dayOf(key: string): Day | null {
  const [year, month, day] = key.split("-").map(Number);
  const valid =
    fourDigits(year) &&
    Number.isInteger(month) &&
    Number.isInteger(day) &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month);
  return valid && dayKey(year, month, day) === key ? { year, month, day } : null;
}

function monthOf(key: string): YearMonth | null {
  const [year, month] = key.split("-").map(Number);
  const valid = fourDigits(year) && Number.isInteger(month) && month >= 1 && month <= 12;
  return valid && monthKey(year, month) === key ? { year, month } : null;
}

const fourDigits = (year: number) => Number.isInteger(year) && year >= 1000 && year <= 9999;

/** The month of a ledger column like "2027-03:in", for a field of the page. */
function ledgerMonth(col: string, fields: Set<string>): YearMonth | null {
  const at = col.indexOf(":");
  return at >= 0 && fields.has(col.slice(at + 1)) ? monthOf(col.slice(0, at)) : null;
}

const compareDays = (a: Day, b: Day) => compareMonths(a, b) || a.day - b.day;

// Excel keeps 15 significant digits; this also turns 0.1+0.2 into 0.3.
const tidy = (n: number) => Number(n.toPrecision(15));

/** The number the app reads in `text`, or the text as it was typed. */
function numberIn(text: string, lang: Lang): Value {
  const number = parseNumber(text, lang);
  // A longer number (an account number, say) stays text, so that no digit is lost.
  if (number === null || (text.match(/\d/g)?.length ?? 0) > 15) return text;
  return tidy(number);
}

/** Columns the app counts with. A time stays as it was written ("7:30"), like any text. */
const counted = (field: Field) =>
  field.type === "number" || field.type === "mark" || (!!field.formula && field.type !== "time");

const valuesOf = (fields: Field[], texts: string[], lang: Lang): Value[] =>
  fields.map((f, i) => (counted(f) ? numberIn(texts[i], lang) : texts[i]));

const typed = (fields: Field[], texts: string[]) =>
  fields.some((f, i) => !f.formula && texts[i] !== "");

const label = (field: Field) => field.label.trim() || field.id;

/** Column names as the app shows them, made unique so that Notion keeps every column. */
function unique(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((name) => {
    let header = name;
    for (let n = 2; seen.has(header.toLowerCase()); n++) header = `${name} (${n})`;
    seen.add(header.toLowerCase());
    return header;
  });
}

function groupColumn(groups: Group[] | undefined, words: Words) {
  const labels = new Map((groups ?? []).map((g) => [g.id, g.label]));
  return {
    header: labels.size ? [words.group] : [],
    of: (item: Item) => (labels.size ? [labels.get(item.group) ?? ""] : []),
  };
}

const yearsOr = (years: Set<number>, today: Day) =>
  years.size ? [...years].sort((a, b) => a - b) : [today.year];

function daysRows(page: PageOf<"days">, sheet: Sheet, lang: Lang, today: Day): Value[][] {
  const months = new Map<string, YearMonth>();
  for (const row of sheet.rows(page.id).keys()) {
    const day = dayOf(row);
    if (day) months.set(monthKey(day.year, day.month), { year: day.year, month: day.month });
  }
  return [...months.values()].sort(compareMonths).flatMap(({ year, month }) =>
    monthTable(page, sheet, year, month, today, lang)
      .rows.filter((row) => typed(page.fields, row.values))
      .map((row) => [{ year, month, day: row.day }, ...valuesOf(page.fields, row.values, lang)]),
  );
}

function monthsRows(page: PageOf<"months">, sheet: Sheet, lang: Lang): Value[][] {
  const years = new Set<number>();
  for (const row of sheet.rows(page.id).keys()) {
    const month = monthOf(row);
    if (month) years.add(month.year);
  }
  return [...years]
    .sort((a, b) => a - b)
    .flatMap((year) =>
      monthsTable(page, sheet, year, lang)
        .rows.filter((row) => typed(page.fields, row.values))
        .map((row) => [row.key, ...valuesOf(page.fields, row.values, lang)]),
    );
}

/** The year table as the app shows it, and every day entry, which it shows a month at a time. */
function itemsTables(
  page: PageOf<"items">,
  sheet: Sheet,
  lang: Lang,
  today: Day,
  words: Words,
): [string[], Value[][]][] {
  const items = itemsOf(page, sheet);
  const group = groupColumn(page.groups, words);
  // Real days only: the app shows no other column, and one like "2027-13-01" breaks its sums.
  const days = items.map(
    (item) => new Map([...(sheet.rows(page.id).get(item.id) ?? [])].filter(([col]) => dayOf(col))),
  );
  const years = new Set<number>();
  const entries: { day: Day; item: number; text: string }[] = [];
  days.forEach((cells, item) => {
    for (const [col, text] of cells) {
      const day = dayOf(col)!;
      years.add(day.year);
      entries.push({ day, item, text });
    }
  });
  entries.sort((a, b) => compareDays(a.day, b.day) || a.item - b.item);

  const byYear = yearsOr(years, today).flatMap((year) =>
    items.map((item, i) => {
      const months = itemMonths(item, days[i], year, lang).map((text) => numberIn(text, lang));
      return [year, ...group.of(item), item.name, ...months.slice(1), months[0]];
    }),
  );
  const byDay = entries.map(({ day, item, text }) => [
    day,
    ...group.of(items[item]),
    items[item].name,
    numberIn(text, lang),
  ]);
  return [
    [[words.year, ...group.header, words.item, ...ROMAN, words.total], byYear],
    [[words.date, ...group.header, words.item, words.entry], byDay],
  ];
}

function ledgerTable(
  page: PageOf<"ledger">,
  sheet: Sheet,
  lang: Lang,
  today: Day,
  words: Words,
): [string[], Value[][]] {
  const items = itemsOf(page, sheet);
  const group = groupColumn(page.groups, words);
  const fields = new Set(page.fields.map((f) => f.id));
  const years = new Set<number>();
  for (const item of items) {
    for (const col of sheet.rows(page.id).get(item.id)?.keys() ?? []) {
      const month = ledgerMonth(col, fields);
      if (month) years.add(month.year);
    }
  }
  const header = [
    words.year,
    ...group.header,
    words.item,
    ...ROMAN.flatMap((roman) => page.fields.map((f) => `${roman} ${label(f)}`)),
    ...page.fields.map((f) => `${words.total} ${label(f)}`),
  ];
  const rows = yearsOr(years, today).flatMap((year) =>
    items.map((item) => [
      year,
      ...group.of(item),
      item.name,
      ...ROMAN.flatMap((_, m) =>
        page.fields.map((f) =>
          numberIn(sheet.get(page.id, item.id, ledgerCol(year, m + 1, f.id)), lang),
        ),
      ),
      ...page.fields.map((f) => {
        const sum = itemYear(page, sheet, item.id, f.id, year, lang);
        return sum === null ? "" : tidy(sum);
      }),
    ]),
  );
  return [header, rows];
}

/** A monthly list has a row for its month fields first, then that month's rows. */
function listTable(
  page: PageOf<"list">,
  sheet: Sheet,
  lang: Lang,
  words: Words,
): [string[], Value[][]] {
  const fields = page.fields;
  if (!page.monthly) {
    const rows = listRows(page, sheet, lang).filter((row) => typed(fields, row.values));
    return [fields.map(label), rows.map((row) => valuesOf(fields, row.values, lang))];
  }
  const own = page.monthFields ?? [];
  const months = new Map<string, YearMonth>();
  for (const row of sheet.rows(page.id).keys()) {
    const key = row.split("/")[0];
    const month = monthOf(key);
    if (month) months.set(key, month);
  }
  const rows = [...months]
    .sort(([, a], [, b]) => compareMonths(a, b))
    .flatMap(([key]) => {
      const totals = monthFieldValues(page, sheet, key, lang);
      const head = typed(own, totals)
        ? [[key, ...fields.map(() => ""), ...valuesOf(own, totals, lang)]]
        : [];
      const list = listRows(page, sheet, lang, key)
        .filter((row) => typed(fields, row.values))
        .map((row) => [key, ...valuesOf(fields, row.values, lang), ...own.map(() => "")]);
      return [...head, ...list];
    });
  return [[words.month, ...fields.map(label), ...own.map(label)], rows];
}

/**
 * A project's tables: its journal, a row a day with something written, and each section of
 * entries or quotes, a row an entry from the oldest, dated by the day it was begun.
 */
function projectTables(page: PageOf<"project">, sheet: Sheet, lang: Lang, words: Words) {
  return page.sections
    .filter((section) => !section.hidden)
    .map((section): [Section, [string[], Value[][]]] => {
      if (section.kind === "notes") {
        const rows = entriesOf(sheet, page.id, section.id)
          .reverse()
          .filter((entry) => entry.title || entry.text)
          .map(({ at, title, text }): Value[] => [at ? dayAt(at) : "", title, text]);
        return [section, [[words.date, words.title, words.text], rows]];
      }
      if (section.kind === "quotes") {
        const rows = entriesOf(sheet, page.id, section.id)
          .reverse()
          .filter((entry) => entry.text)
          .map(({ at, text }): Value[] => [at ? dayAt(at) : "", text]);
        return [section, [[words.date, words.quote], rows]];
      }
      const fields = section.fields ?? [];
      const days = [...sheet.rows(page.id)]
        .filter(([row, cells]) => dayOf(row) && fields.some((f) => cells.get(f.id)))
        .map(([row]) => row)
        .sort();
      // A number box may hold words after the number ("5K slow pace"): its column has the
      // number, to add up, and the column next to it what was typed, so no word is lost.
      const typed = new Set(
        fields
          .filter((f) => days.some((row) => withWords(sheet.get(page.id, row, f.id), f, lang)))
          .map((f) => f.id),
      );
      const rows = days.map((row): Value[] => [
        dayOf(row)!,
        ...fields.flatMap((f) => {
          const text = sheet.get(page.id, row, f.id);
          if (f.type !== "number") return [text];
          return typed.has(f.id) ? [numberIn(text, lang), text] : [numberIn(text, lang)];
        }),
      ]);
      const header = fields.flatMap((f) => {
        const name = f.label.trim() || f.id;
        const column = f.unit ? `${name} (${f.unit})` : name;
        return typed.has(f.id) ? [column, `${name} (${words.typed})`] : [column];
      });
      return [section, [[words.date, ...header], rows]];
    });
}

/** A number the table shows as a number, typed with more than its unit: "5K slow pace". */
function withWords(text: string, field: JournalField, lang: Lang): boolean {
  if (field.type !== "number" || typeof numberIn(text, lang) !== "number") return false;
  const unit = field.unit?.toLowerCase();
  const rest =
    unit && text.trim().toLowerCase().endsWith(unit) ? text.trim().slice(0, -unit.length) : text;
  return /[^\d\s.,:+-]/.test(rest);
}

/**
 * The desk's to-do list, a row a task from the oldest: its text, and the days it was added,
 * lifted into NOW and ticked off.
 */
function deskTable(page: PageOf<"desk">, sheet: Sheet, words: Words): [string[], Value[][]] {
  const day = (text = ""): Value => dayOf(text) ?? text;
  const rows = [...sheet.rows(page.id)]
    .filter(([, cells]) => cells.get("task"))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([row, cells]): Value[] => {
      const at = rowTime(row);
      return [
        cells.get("task")!,
        at ? dayAt(at) : "",
        day(cells.get("now")),
        day(cells.get("done")),
      ];
    });
  return [[words.task, words.added, words.now, words.done], rows];
}

const dayAt = (at: number): Day => {
  const date = new Date(at);
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
};

// The file of hidden notes is taken, and Windows can't open a file named like a device.
const RESERVED = /^(ukryte|hidden|con|prn|aux|nul|com\d|lpt\d)$/;

/** The tables of every tab, in the order of the tabs. */
export function pageTables(layout: Layout, sheet: Sheet, today: Day): Table[] {
  const { lang } = layout;
  const words = WORDS[lang];
  const names = NAMES[lang];
  // Numbers as the app reads them, in the language they were typed in.
  const numbers = numbersOf(layout);
  return layout.pages.flatMap((page) => {
    const file = RESERVED.test(page.id) ? `${page.id}-${names.tab}` : page.id;
    const table = ([header, rows]: [string[], Value[][]], daily = false): Table => ({
      file: daily ? `${page.id}-${names.days}` : file,
      name: page.title,
      suffix: daily ? ` (${names.days})` : "",
      fallback: page.id,
      header: unique(header),
      rows,
    });
    switch (page.kind) {
      case "days":
        return [
          table([[words.date, ...page.fields.map(label)], daysRows(page, sheet, numbers, today)]),
        ];
      case "months": {
        const rows = monthsRows(page, sheet, numbers);
        return [table([[words.month, ...page.fields.map(label)], rows])];
      }
      case "items": {
        const [byYear, byDay] = itemsTables(page, sheet, numbers, today, words);
        return [table(byYear), table(byDay, true)];
      }
      case "ledger":
        return [table(ledgerTable(page, sheet, numbers, today, words))];
      case "list":
        return [table(listTable(page, sheet, numbers, words))];
      case "project":
        if (page.hidden) return [];
        return projectTables(page, sheet, numbers, words).map(([section, [header, rows]]) => ({
          file: `${page.id}-${section.id}`,
          name: page.title,
          suffix: ` (${section.title})`,
          fallback: page.id,
          header: unique(header),
          rows,
        }));
      case "desk":
        return [table(deskTable(page, sheet, words))];
    }
  });
}

type CellRef = { page: string; row: string; col: string; value: string };

/**
 * Whether one of the tables shows a stored cell. A cell they don't show (a column or tab
 * since removed, an item taken out of view) goes into a list of its own, so nothing is lost.
 */
export function shownBy(layout: Layout, sheet: Sheet): (cell: CellRef) => boolean {
  const pages = new Map(layout.pages.map((page) => [page.id, showsOn(page, sheet)]));
  return (cell) => pages.get(cell.page)?.(cell.row, cell.col, cell.value) ?? false;
}

function showsOn(page: Page, sheet: Sheet): (row: string, col: string, value: string) => boolean {
  const inputs = (fields: Field[]) => new Set(fields.filter((f) => !f.formula).map((f) => f.id));
  switch (page.kind) {
    case "days": {
      const ids = inputs(page.fields);
      return (row, col) => ids.has(col) && dayOf(row) !== null;
    }
    case "months": {
      const ids = inputs(page.fields);
      return (row, col) => ids.has(col) && monthOf(row) !== null;
    }
    case "items":
    case "ledger": {
      const groups = new Set((page.groups ?? []).map((g) => g.id));
      const fields = page.kind === "ledger" ? new Set(page.fields.map((f) => f.id)) : null;
      return (row, col, value) => {
        if (sheet.get(page.id, row, "hidden")) return false;
        if (col === "name" || col === "order") return true;
        if (col === "group") return groups.has(value);
        return fields ? ledgerMonth(col, fields) !== null : col === "show" || !!dayOf(col);
      };
    }
    case "list": {
      const ids = inputs(page.fields);
      // As in listRows: a list that is not monthly leaves out rows of months.
      if (!page.monthly) return (row, col) => ids.has(col) && !/^\d{4}-\d{2}(\/|$)/.test(row);
      const own = inputs(page.monthFields ?? []);
      return (row, col) => {
        const at = row.indexOf("/");
        if (at < 0) return own.has(col) && monthOf(row) !== null;
        return ids.has(col) && monthOf(row.slice(0, at)) !== null;
      };
    }
    case "project": {
      if (page.hidden) return () => false;
      const sections = page.sections.filter((s) => !s.hidden);
      const fields = new Set(
        sections.flatMap((s) => (s.kind === "journal" ? (s.fields ?? []) : [])).map((f) => f.id),
      );
      const notes = new Set(sections.filter((s) => s.kind === "notes").map((s) => s.id));
      const quotes = new Set(sections.filter((s) => s.kind === "quotes").map((s) => s.id));
      // A journal's lines are the dated rows; an entry's row is its section, "/" and its id.
      return (row, col) => {
        const at = row.indexOf("/");
        if (at < 0) return fields.has(col) && dayOf(row) !== null;
        const section = row.slice(0, at);
        if (quotes.has(section)) return col === "text";
        return notes.has(section) && (col === "title" || col === "text");
      };
    }
    case "desk":
      // A task's row holds its text; the other cells of a task whose text was cleared are in
      // no row of the table.
      return (row, col) =>
        (col === "task" || col === "now" || col === "done") && !!sheet.get(page.id, row, "task");
  }
}
