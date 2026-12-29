import {
  compareMonths,
  dayKey,
  daysInMonth,
  isDayOff,
  weekday,
  type Lang,
  type YearMonth,
} from "./dates.ts";
import { compile, evaluate } from "./formula.ts";
import type { Field, PageOf, Summary } from "./layout.ts";
import type { Sheet } from "./sheet.ts";
import { amount, formatNumber, formatTime, parseNumber, parseTime, roundTo } from "./values.ts";

export interface Day extends YearMonth {
  day: number;
}

export interface DayRow {
  day: number;
  key: string;
  weekday: number;
  off: boolean;
  /** Typed text for input columns, the result for computed ones. */
  values: string[];
}

export interface MonthTable {
  year: number;
  month: number;
  rows: DayRow[];
  top: string[][];
  bottom: string[][];
}

type DaysPage = PageOf<"days">;

/** The value a column holds as a number: hours for times, 1 for a mark like "d" or "×". */
export function cellNumber(field: Field, text: string, lang: Lang = "pl"): number | null {
  if (field.type === "time") {
    const minutes = parseTime(text);
    return minutes === null ? null : minutes / 60;
  }
  if (field.type === "mark") return amount(text, lang);
  return parseNumber(text, lang);
}

/** How many days of the month count for averages and plans: all of a past month, today's day of this one. */
export function countedDays(year: number, month: number, today: Day): number {
  const order = compareMonths({ year, month }, today);
  if (order < 0) return daysInMonth(year, month);
  return order === 0 ? today.day : 0;
}

export function formatValue(field: Field | undefined, value: number, lang: Lang): string {
  return field?.type === "time" ? formatTime(Math.round(value * 60)) : formatNumber(value, lang);
}

function evaluateRow(
  fields: Field[],
  inputs: Map<string, number | null>,
  context: Record<string, number>,
) {
  const results = new Map<string, number | null>();
  const busy = new Set<string>();
  const lookup = (name: string): number | null => {
    if (Object.hasOwn(context, name)) return context[name];
    if (inputs.has(name)) return inputs.get(name)!;
    if (results.has(name)) return results.get(name)!;
    const field = fields.find((f) => f.id === name);
    if (!field?.formula || busy.has(name)) return null;
    busy.add(name);
    const value = evaluate(compile(field.formula), lookup);
    busy.delete(name);
    results.set(name, value);
    return value;
  };
  return lookup;
}

export function monthTable(
  page: DaysPage,
  sheet: Sheet,
  year: number,
  month: number,
  today: Day,
  lang: Lang,
): MonthTable {
  const fields = page.fields;
  const n = daysInMonth(year, month);
  const running = new Map<string, number>();
  const perField = fields.map(() => [] as number[]);
  const rows: DayRow[] = [];

  for (let day = 1; day <= n; day++) {
    const key = dayKey(year, month, day);
    const texts = fields.map((f) => (f.formula ? "" : sheet.get(page.id, key, f.id)));
    const inputs = new Map<string, number | null>();
    fields.forEach((f, i) => {
      if (!f.formula) inputs.set(f.id, cellNumber(f, texts[i], lang));
    });
    const lookup = evaluateRow(fields, inputs, { day, days: n, month, year });
    const filled = texts.some((t) => t !== "");

    const values = fields.map((field, i) => {
      if (!field.formula) {
        const value = inputs.get(field.id);
        if (texts[i] !== "" && value !== null && value !== undefined) perField[i].push(value);
        return texts[i];
      }
      const value = lookup(field.id);
      if (!filled || value === null) return "";
      if (field.running) {
        const total = (running.get(field.id) ?? 0) + value;
        running.set(field.id, total);
        return formatValue(field, total, lang);
      }
      perField[i].push(value);
      return formatValue(field, value, lang);
    });

    rows.push({
      day,
      key,
      weekday: weekday(year, month, day),
      off: isDayOff(year, month, day),
      values,
    });
  }

  const counted = countedDays(year, month, today);
  const ctx: SummaryContext = { page, sheet, year, month, n, counted, lang };
  const summaries = (pick: (f: Field) => Summary[] | undefined) => {
    const depth = Math.max(0, ...fields.map((f) => pick(f)?.length ?? 0));
    return Array.from({ length: depth }, (_, row) =>
      fields.map((field, i) => {
        const s = pick(field)?.[row];
        if (!s) return "";
        const values = s.fn === "count" ? filled(rows.map((r) => r.values[i])) : perField[i];
        return summarize(s, field, values, ctx);
      }),
    );
  };

  return { year, month, rows, top: summaries((f) => f.top), bottom: summaries((f) => f.bottom) };
}

interface SummaryContext {
  page: DaysPage;
  sheet: Sheet;
  year: number;
  month: number;
  n: number;
  counted: number;
  lang: Lang;
}

function monthValues(ctx: SummaryContext, field: Field, month: number): number[] {
  const values: number[] = [];
  for (let day = 1; day <= daysInMonth(ctx.year, month); day++) {
    const text = ctx.sheet.get(ctx.page.id, dayKey(ctx.year, month, day), field.id);
    const value = cellNumber(field, text, ctx.lang);
    if (value !== null) values.push(value);
  }
  return values;
}

/**
 * The average of clock times, taken around the clock: 23:00 and 0:30 give 23:45, not 11:45.
 * Times that don't cross midnight get their plain average.
 */
function clockAverage(hours: number[]): number | null {
  let x = 0;
  let y = 0;
  for (const h of hours) {
    x += Math.cos((h / 12) * Math.PI);
    y += Math.sin((h / 12) * Math.PI);
  }
  if (Math.hypot(x, y) < 1e-9) return null;
  const center = (Math.atan2(y, x) / Math.PI) * 12;
  const unwrapped = hours.map((h) => h + 24 * Math.round((center - h) / 24));
  const minutes = Math.round((unwrapped.reduce((a, b) => a + b, 0) / hours.length) * 60);
  return (((minutes % 1440) + 1440) % 1440) / 60;
}

/** What "count" counts: the filled cells, words too (names in a list), one each. */
export const filled = (texts: string[]): number[] => texts.filter((t) => t !== "").map(() => 1);

/** sum, count, avg (per filled cell unless `divisor` is given), min and max, rounded and labelled. */
export function basicSummary(
  s: Summary,
  field: Field | undefined,
  values: number[],
  lang: Lang,
  divisor?: number,
): { value: number; text: string } | null {
  if (!values.length) return null;
  const total = values.reduce((a, b) => a + b, 0);
  let value: number;
  switch (s.fn) {
    case "count":
      value = values.length;
      break;
    case "avg": {
      const clock = field?.type === "time" && divisor === undefined;
      const average = clock ? clockAverage(values) : total / (divisor ?? values.length);
      if (average === null) return null;
      value = average;
      break;
    }
    case "min":
      value = Math.min(...values);
      break;
    case "max":
      value = Math.max(...values);
      break;
    default:
      value = total;
  }
  if (s.round) value = roundTo(value, s.round);
  let text = s.fn === "count" ? formatNumber(value, lang) : formatValue(field, value, lang);
  if (s.unit) text += ` ${s.unit}`;
  if (s.label) text = `${s.label} ${text}`;
  return { value, text };
}

function summarize(s: Summary, field: Field, values: number[], ctx: SummaryContext): string {
  if (!values.length) return "";
  const { lang } = ctx;
  if (s.fn === "ytd") {
    let sum = 0;
    for (let m = 1; m <= ctx.month; m++) {
      const vals = m === ctx.month ? values : monthValues(ctx, field, m);
      sum += vals.reduce((a, b) => a + b, 0);
    }
    const avg = roundTo(sum / ctx.month, s.round ?? 1);
    return `${formatNumber(sum, lang)}/${formatNumber(avg, lang)}`;
  }

  const divisor = s.fn === "avg" && s.per === "days" ? Math.max(ctx.counted, 1) : undefined;
  const result = basicSummary(s, field, values, lang, divisor)!;
  const value = result.value;
  let text = result.text;
  if (s.vs) {
    const plan = ctx.page.fields.find((f) => f.id === s.vs);
    const at: Record<string, number> = {
      day: ctx.counted,
      days: ctx.n,
      month: ctx.month,
      year: ctx.year,
    };
    const target = plan?.formula
      ? evaluate(compile(plan.formula), (name) => (Object.hasOwn(at, name) ? at[name] : null))
      : null;
    if (target !== null && ctx.counted > 0) {
      text += ` (${formatNumber(value - target, lang, { sign: true })})`;
    }
  }
  return text;
}
