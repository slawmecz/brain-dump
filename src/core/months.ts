import { monthKey, type Lang } from "./dates.ts";
import { basicSummary, cellNumber, filled, formatValue } from "./days.ts";
import { compile, evaluate } from "./formula.ts";
import type { PageOf } from "./layout.ts";
import type { Sheet } from "./sheet.ts";

/** A year with the months as rows (weight of a few people, say). Rows are stored as "2027-03". */
export interface MonthsRow {
  month: number;
  key: string;
  values: string[];
}

export function monthsTable(page: PageOf<"months">, sheet: Sheet, year: number, lang: Lang) {
  const perField = page.fields.map(() => [] as number[]);
  const rows: MonthsRow[] = [];

  for (let month = 1; month <= 12; month++) {
    const key = monthKey(year, month);
    const texts = page.fields.map((f) => (f.formula ? "" : sheet.get(page.id, key, f.id)));
    const inputs = page.fields.map((f, i) => (f.formula ? null : cellNumber(f, texts[i], lang)));
    const filled = texts.some((t) => t !== "");
    const lookup = (name: string): number | null => {
      if (name === "month") return month;
      if (name === "year") return year;
      const i = page.fields.findIndex((f) => f.id === name);
      return i < 0 ? null : inputs[i];
    };
    const values = page.fields.map((field, i) => {
      const value = field.formula ? evaluate(compile(field.formula), lookup) : inputs[i];
      if (value !== null && (field.formula ? filled : true)) perField[i].push(value);
      if (!field.formula) return texts[i];
      return filled && value !== null ? formatValue(field, value, lang) : "";
    });
    rows.push({ month, key, values });
  }

  const depth = Math.max(0, ...page.fields.map((f) => f.bottom?.length ?? 0));
  const bottom = Array.from({ length: depth }, (_, level) =>
    page.fields.map((field, i) => {
      const s = field.bottom?.[level];
      if (!s) return "";
      const values = s.fn === "count" ? filled(rows.map((r) => r.values[i])) : perField[i];
      return basicSummary(s, field, values, lang)?.text ?? "";
    }),
  );
  return { rows, bottom };
}
