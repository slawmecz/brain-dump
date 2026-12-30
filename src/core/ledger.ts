import { monthKey, type Lang } from "./dates.ts";
import { compile, evaluate } from "./formula.ts";
import type { PageOf } from "./layout.ts";
import type { Sheet } from "./sheet.ts";
import { formatNumber, parseNumber } from "./values.ts";

/**
 * A ledger is a yearly table of items (budget categories, say) with a few numbers per month,
 * e.g. money in and out. A cell's column is "<year>-<month>:<field>", like "2027-03:in".
 */
type LedgerPage = PageOf<"ledger">;

export const ledgerCol = (year: number, month: number, field: string) =>
  `${monthKey(year, month)}:${field}`;

export interface LedgerTotals {
  /** fieldTotals[field][m]: m = 0 for the whole year, 1-12 for months. */
  fieldTotals: Record<string, (number | null)[]>;
  /** One row per page total (e.g. balance), m = 0 for the whole year. */
  totals: (number | null)[][];
}

export function itemYear(
  page: LedgerPage,
  sheet: Sheet,
  itemId: string,
  field: string,
  year: number,
  lang: Lang,
): number | null {
  let sum = 0;
  let found = false;
  for (let m = 1; m <= 12; m++) {
    const value = parseNumber(sheet.get(page.id, itemId, ledgerCol(year, m, field)), lang);
    if (value !== null) {
      sum += value;
      found = true;
    }
  }
  return found ? sum : null;
}

export function ledgerTotals(
  page: LedgerPage,
  sheet: Sheet,
  itemIds: string[],
  year: number,
  lang: Lang,
): LedgerTotals {
  const fieldTotals: Record<string, (number | null)[]> = {};
  for (const field of page.fields) {
    const months: (number | null)[] = new Array(13).fill(null);
    for (const id of itemIds) {
      for (let m = 1; m <= 12; m++) {
        const value = parseNumber(sheet.get(page.id, id, ledgerCol(year, m, field.id)), lang);
        if (value === null) continue;
        months[m] = (months[m] ?? 0) + value;
        months[0] = (months[0] ?? 0) + value;
      }
    }
    fieldTotals[field.id] = months;
  }

  const totals = (page.totals ?? []).map((total) => {
    const expr = compile(total.formula);
    const row: (number | null)[] = new Array(13).fill(null);
    let running = 0;
    for (let m = 0; m <= 12; m++) {
      const any = page.fields.some((f) => fieldTotals[f.id][m] !== null);
      if (!any) continue;
      const value = evaluate(expr, (name) =>
        Object.hasOwn(fieldTotals, name) ? (fieldTotals[name][m] ?? 0) : null,
      );
      if (value === null) continue;
      if (total.running && m > 0) {
        running += value;
        row[m] = running;
      } else {
        row[m] = value;
      }
    }
    if (total.running) {
      for (let m = 1; m <= 12; m++) if (row[m] !== null) row[0] = row[m];
    }
    return row;
  });

  return { fieldTotals, totals };
}

export function formatAmount(value: number | null, lang: Lang, sign = false): string {
  return value === null ? "" : formatNumber(value, lang, { sign });
}
