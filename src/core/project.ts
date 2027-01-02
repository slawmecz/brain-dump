import { dayKey, daysInMonth, type Lang } from "./dates.ts";
import type { Day } from "./days.ts";
import type { JournalField } from "./layout.ts";
import type { Sheet } from "./sheet.ts";
import { formatHours, formatNumber, parseNumber } from "./values.ts";

/** The journal column the desk adds up for the week, in every project that has one. */
export const HOURS = "hours";

/** A journal's line for a day: its row is the date. */
const DAY_ROW = /^\d{4}-\d{2}-\d{2}$/;

export interface Entry {
  /** The cell row: the section's id, a slash and the entry's own id. */
  row: string;
  title: string;
  text: string;
  /** When it was made, read from its id; 0 for an id that doesn't tell. */
  at: number;
}

/** When a row id made by newRowId was made: its first nine characters are the time. */
export function rowTime(id: string): number {
  return /^[0-9a-z]{9}/.test(id) ? parseInt(id.slice(0, 9), 36) : 0;
}

/** A section's entries, newest first. A cleared entry has no cells left, so it is not here. */
export function entriesOf(sheet: Sheet, page: string, section: string): Entry[] {
  const prefix = `${section}/`;
  const found: Entry[] = [];
  for (const [row, cells] of sheet.rows(page)) {
    if (!row.startsWith(prefix)) continue;
    const id = row.slice(prefix.length);
    const title = cells.get("title") ?? "";
    const text = cells.get("text") ?? "";
    found.push({ row, title, text, at: rowTime(id) });
  }
  return found.sort((a, b) => (a.row < b.row ? 1 : a.row > b.row ? -1 : 0));
}

/** The day that many days later, or earlier for a negative number. */
export const addDays = ({ year, month, day }: Day, days: number): Day => {
  const date = new Date(year, month - 1, day + days);
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
};

const keyOf = (day: Day) => dayKey(day.year, day.month, day.day);

/** The days of the week of `day`, Monday first. */
export function weekOf(day: Day): string[] {
  const back = (new Date(day.year, day.month - 1, day.day).getDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => keyOf(addDays(day, i - back)));
}

export function monthDays(year: number, month: number): string[] {
  return Array.from({ length: daysInMonth(year, month) }, (_, i) => dayKey(year, month, i + 1));
}

/**
 * The days a journal shows, newest first: every day of this week and the week before, so any
 * of them can be filled in, and the other days that hold something in the given columns. Those
 * after today come from a device or a Clockify profile in a time zone ahead, or a wrong date.
 * In a project that `starts` later, the empty days before its first day are left out.
 */
export function journalDays(sheet: Sheet, page: string, fields: string[], today: Day, starts = "") {
  const week = weekOf(addDays(today, -7))[0];
  const first = starts > week ? starts : week;
  const recent: string[] = [];
  for (let day = today; keyOf(day) >= first; day = addDays(day, -1)) recent.push(keyOf(day));
  const later: string[] = [];
  const older: string[] = [];
  for (const [row, cells] of sheet.rows(page)) {
    if (!DAY_ROW.test(row) || !fields.some((f) => cells.get(f))) continue;
    if (row < first) older.push(row);
    else if (row > keyOf(today)) later.push(row);
  }
  return { later: later.sort().reverse(), recent, older: older.sort().reverse() };
}

/**
 * The sum or the average of a number column over the given days, as its `total` says; null
 * when no day holds a number it can read. A day that holds words only is not counted.
 */
export function columnTotal(
  sheet: Sheet,
  page: string,
  field: JournalField,
  days: string[],
  lang: Lang,
): number | null {
  if (field.type !== "number" || !field.total) return null;
  const values: number[] = [];
  for (const day of days) {
    const value = parseNumber(sheet.get(page, day, field.id), lang);
    if (value !== null) values.push(value);
  }
  if (!values.length) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  return field.total === "avg" ? sum / values.length : sum;
}

/** "42 km", "avg 81.6 kg" or "Hours 12": a column's sum or average as a line shows it. */
export function totalText(
  field: JournalField,
  total: number,
  numbers: Lang,
  average: string,
): string {
  const value =
    field.id === HOURS
      ? formatHours(total)
      : formatNumber(total, numbers, { decimals: field.total === "avg" ? 1 : 2 });
  const text = field.unit ? `${value} ${field.unit}` : `${field.label} ${value}`;
  return field.total === "avg" ? `${average} ${text}` : text;
}

/** An address the text links to; only http and https, so a note can't hold a script. */
export interface Link {
  href: string;
}

// At most 2,000 characters, so that a long note is cut into parts at once whatever it holds.
const ADDRESS = /\bhttps?:\/\/[^\s<>"]{1,2000}/gi;

/**
 * Where an address ends: a full stop, comma or bracket that ends a sentence after it is not
 * part of it, but a bracket the address opened is.
 */
function addressEnd(address: string): number {
  let unopened = 0;
  for (const c of address) unopened += c === ")" ? 1 : c === "(" ? -1 : 0;
  let end = address.length;
  for (; end > 0; end--) {
    const c = address[end - 1];
    if (c === ")" && unopened > 0) unopened--;
    else if (!".,;:!?'\"".includes(c)) break;
  }
  return end;
}

/** The text cut into plain parts and web addresses. */
export function withLinks(text: string): (string | Link)[] {
  const parts: (string | Link)[] = [];
  let last = 0;
  for (const match of text.matchAll(ADDRESS)) {
    const href = match[0].slice(0, addressEnd(match[0]));
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push({ href });
    last = match.index + href.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
