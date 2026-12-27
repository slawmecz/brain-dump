import type { Lang } from "./dates.ts";
import { basicSummary, cellNumber, filled } from "./days.ts";
import { compile, evaluate } from "./formula.ts";
import type { PageOf } from "./layout.ts";
import type { Sheet } from "./sheet.ts";
import { daysBetween, formatNumber, parseDate, type DateParts } from "./values.ts";

type ListPage = PageOf<"list">;

export interface ListRow {
  id: string;
  /** Typed text for input columns, the result for computed ones. */
  values: string[];
  numbers: (number | null)[];
}

/** Rows of a monthly list are stored as "<year>-<month>/<id>". */
export const monthRowId = (month: string, id: string) => `${month}/${id}`;

function createdYear(rowId: string): number {
  const monthly = /^(\d{4})-\d{2}\//.exec(rowId);
  if (monthly) return Number(monthly[1]);
  const ms = parseInt(rowId.slice(0, 9), 36);
  return new Date(Number.isFinite(ms) ? ms : Date.now()).getUTCFullYear();
}

/**
 * Rows in the order they were added. Computed columns can use the other columns plus
 * "nr" (position since the last row with a date, so the rows under each date count 1, 2, 3...)
 * and "gap" (days since the previous date, on rows that have one).
 */
export function listRows(page: ListPage, sheet: Sheet, lang: Lang, month?: string): ListRow[] {
  const ids = [...sheet.rows(page.id).keys()]
    .filter((id) => (month ? id.startsWith(`${month}/`) : !/^\d{4}-\d{2}(\/|$)/.test(id)))
    .sort();
  const dateField = page.fields.find((f) => f.type === "date" && !f.formula);

  let nr = 0;
  let lastDate: DateParts | null = null;
  return ids.map((id) => {
    const texts = page.fields.map((f) => (f.formula ? "" : sheet.get(page.id, id, f.id)));
    const date = dateField
      ? parseDate(sheet.get(page.id, id, dateField.id), createdYear(id))
      : null;
    nr = date ? 1 : nr + 1;
    const gap = date && lastDate ? daysBetween(lastDate, date) : null;
    if (date) lastDate = date;

    const inputs = page.fields.map((f, i) => (f.formula ? null : cellNumber(f, texts[i], lang)));
    const lookup = (name: string): number | null => {
      if (name === "nr") return nr;
      if (name === "gap") return gap;
      const i = page.fields.findIndex((f) => f.id === name);
      return i < 0 ? null : inputs[i];
    };

    const numbers = page.fields.map((field, i) =>
      field.formula ? evaluate(compile(field.formula), lookup) : inputs[i],
    );
    const values = page.fields.map((field, i) => {
      if (!field.formula) return texts[i];
      const value = numbers[i];
      return value === null ? "" : formatNumber(value, lang);
    });
    return { id, values, numbers };
  });
}

/**
 * Groups by a column (a category), sorted by name; rows without one come last.
 * A row in `pinned` stays in the group it had when its editing started,
 * so it does not jump away while its category is being typed.
 */
export function groupRows(
  page: ListPage,
  rows: ListRow[],
  pinned?: ReadonlyMap<string, string>,
): { name: string; rows: ListRow[] }[] {
  const index = page.fields.findIndex((f) => f.id === page.groupBy);
  if (index < 0) return [{ name: "", rows }];
  const groups = new Map<string, { name: string; rows: ListRow[] }>();
  for (const row of rows) {
    const name = (pinned?.get(row.id) ?? row.values[index]).trim();
    const key = name.toLocaleLowerCase("pl");
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { name, rows: [row] });
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (!a ? 1 : !b ? -1 : a.localeCompare(b, "pl")))
    .map(([, group]) => group);
}

export function listSummaries(page: ListPage, rows: ListRow[], lang: Lang): string[][] {
  const depth = Math.max(0, ...page.fields.map((f) => f.bottom?.length ?? 0));
  return Array.from({ length: depth }, (_, level) =>
    page.fields.map((field, i) => {
      const s = field.bottom?.[level];
      if (!s) return "";
      const values =
        s.fn === "count"
          ? filled(rows.map((row) => row.values[i]))
          : rows.map((row) => row.numbers[i]).filter((v): v is number => v !== null);
      return basicSummary(s, field, values, lang)?.text ?? "";
    }),
  );
}

/** The month fields of a monthly list (income, costs and so on), stored on row "<year>-<month>". */
export function monthFieldValues(
  page: ListPage,
  sheet: Sheet,
  month: string,
  lang: Lang,
): string[] {
  const fields = page.monthFields ?? [];
  const lookup = (name: string): number | null => {
    const field = fields.find((f) => f.id === name);
    if (!field || field.formula) return null;
    return cellNumber(field, sheet.get(page.id, month, field.id), lang);
  };
  return fields.map((field) => {
    if (!field.formula) return sheet.get(page.id, month, field.id);
    const value = evaluate(compile(field.formula), lookup);
    return value === null ? "" : formatNumber(value, lang);
  });
}
