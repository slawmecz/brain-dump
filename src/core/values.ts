import { ROMAN, type Lang } from "./dates.ts";

const LOCALE: Record<Lang, string> = { pl: "pl-PL", en: "en-GB" };

function parsePlain(text: string, lang: Lang): number | null {
  let s = text;
  // In English "81,4" is still 81.4: a comma before one or two last digits is a decimal mark.
  if (lang === "en") s = /^\d+,\d{1,2}$/.test(s) ? s.replace(",", ".") : s.replace(/,/g, "");
  else if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(s)) return null;
  return Number(s);
}

const TERM = /^[x×]?(\d[\d.,]*)[a-ząćęłńóśźż.×]*$/i;

// Digits with spaces between them, and the only way spaces may group them: "1 600", "12 500".
const SPACED = /\d[\d\s\u00a0]*\d/g;
const GROUPED = /^\d{1,3}([\s\u00a0]\d{3})+$/;

function parseOne(text: string, lang: Lang): number | null {
  // "900 1600" is two amounts or a typo, never nine million.
  if (text.match(SPACED)?.some((run) => /[\s\u00a0]/.test(run) && !GROUPED.test(run))) {
    return null;
  }
  const s = text.replace(/[\s\u00a0]/g, "");

  const hm = /^(\d+):([0-5]\d)$/.exec(s);
  if (hm) return Number(hm[1]) + Number(hm[2]) / 60;

  let total = 0;
  for (const part of s.split(/(?=[+-])/)) {
    const sign = part.startsWith("-") ? -1 : 1;
    const body = part.replace(/^[+-]/, "");
    // No amount is this long, and TERM takes seconds over a long run of dots.
    const m = body.length <= 40 ? TERM.exec(body) : null;
    if (!m) return null;
    const value = parsePlain(m[1].replace(/[.,]$/, ""), lang);
    if (value === null) return null;
    total += sign * value;
  }
  return total;
}

/**
 * Reads a number the way people write it by hand: "4", "4,5", "1 500", "5.800",
 * "700+1500" or "700, 1 500" (a sum), "2x", "5 h", "-20". Hours may be written as "4:30".
 * In Polish the comma is the decimal mark; in English it separates thousands, unless one or
 * two digits end the number ("81,4"). A comma followed by a space, or a semicolon, separates
 * amounts in both.
 */
export function parseNumber(text: string, lang: Lang = "pl"): number | null {
  const parts = text.split(/;|,(?=\s)|\n/).filter((part) => part.trim());
  if (!parts.length) return null;
  let total = 0;
  for (const part of parts) {
    const value = parseOne(part, lang);
    if (value === null) return null;
    total += value;
  }
  return total;
}

/** Text with digits that a number or time column cannot read, so no total counts it. */
export function uncounted(type: string | undefined, text: string, lang: Lang): boolean {
  if (!/\d/.test(text)) return false;
  if (type === "number") return parseNumber(text, lang) === null;
  if (type === "time") return parseTime(text) === null;
  return false;
}

/** A filled cell counts as 1 unless it holds a number ("×" is one session, "2x" is two). */
export function amount(text: string, lang: Lang = "pl"): number | null {
  if (!text.trim()) return null;
  return parseNumber(text, lang) ?? 1;
}

/** Minutes after midnight from "13:30", "13.30", "1330", "930" or "13". */
export function parseTime(text: string): number | null {
  const s = text.trim();
  let m = /^(\d{1,2})[:.,](\d{2})$/.exec(s) ?? /^(\d{1,2})(\d{2})$/.exec(s);
  let hours: number, minutes: number;
  if (m) {
    hours = Number(m[1]);
    minutes = Number(m[2]);
  } else if ((m = /^(\d{1,2})$/.exec(s))) {
    hours = Number(m[1]);
    minutes = 0;
  } else {
    return null;
  }
  if (minutes > 59 || hours > 24 || (hours === 24 && minutes > 0)) return null;
  return hours * 60 + minutes;
}

export function formatTime(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Hours as a clock shows them, 60 minutes to the hour: 0.75 as "0:45", -1.5 as "-1:30". */
export const formatHours = (hours: number): string =>
  (hours < 0 ? "-" : "") + formatTime(Math.round(Math.abs(hours) * 60));

/** Tidies a typed time ("1330" -> "13:30") and leaves anything else as typed. */
export function normalizeTime(text: string): string {
  const minutes = parseTime(text);
  return minutes === null ? text.trim() : formatTime(minutes);
}

export function roundTo(value: number, step: number): number {
  return Number((Math.round(value / step) * step).toFixed(10));
}

export function formatNumber(
  value: number,
  lang: Lang,
  options: { sign?: boolean; decimals?: number } = {},
): string {
  return new Intl.NumberFormat(LOCALE[lang], {
    maximumFractionDigits: options.decimals ?? 2,
    useGrouping: "always",
    signDisplay: options.sign ? "exceptZero" : "auto",
  }).format(value);
}

export interface DateParts {
  year: number;
  month: number;
  day: number;
}

function romanMonth(text: string): number {
  return ROMAN.indexOf(text.toUpperCase()) + 1;
}

/** Reads "2027-01-04", "4.01.2027", "4.1.27", "4.01", "4 I 2027" or "4 I". */
export function parseDate(text: string, defaultYear: number): DateParts | null {
  const s = text.trim();
  let year = defaultYear;
  let month: number;
  let day: number;

  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = /^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2}|\d{4}))?$/.exec(s))) {
    [day, month] = [Number(m[1]), Number(m[2])];
    if (m[3]) year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  } else if ((m = /^(\d{1,2})\s*([IVX]+)\.?(?:\s*(\d{4}))?$/i.exec(s))) {
    day = Number(m[1]);
    month = romanMonth(m[2]);
    if (m[3]) year = Number(m[3]);
  } else {
    return null;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || month > 12 || date.getUTCDate() !== day) return null;
  return { year, month, day };
}

export function daysBetween(a: DateParts, b: DateParts): number {
  const ms = Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day);
  return Math.round(ms / 86_400_000);
}
