export type Lang = "pl" | "en";

export const MONTH_NAMES: Record<Lang, string[]> = {
  pl: [
    "Styczeń",
    "Luty",
    "Marzec",
    "Kwiecień",
    "Maj",
    "Czerwiec",
    "Lipiec",
    "Sierpień",
    "Wrzesień",
    "Październik",
    "Listopad",
    "Grudzień",
  ],
  en: [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ],
};

export const WEEKDAYS: Record<Lang, string[]> = {
  pl: ["nd", "pn", "wt", "śr", "cz", "pt", "so"],
  en: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"],
};

export const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

const pad = (n: number) => String(n).padStart(2, "0");

export const dayKey = (year: number, month: number, day: number) =>
  `${year}-${pad(month)}-${pad(day)}`;

export const monthKey = (year: number, month: number) => `${year}-${pad(month)}`;

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 0 = Sunday, like Date.getDay(). */
export function weekday(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export interface YearMonth {
  year: number;
  month: number;
}

export function addMonths({ year, month }: YearMonth, delta: number): YearMonth {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function compareMonths(a: YearMonth, b: YearMonth): number {
  return a.year * 12 + a.month - (b.year * 12 + b.month);
}

/** "December", with the year when it is not this year's. */
export function monthName({ year, month }: YearMonth, lang: Lang, thisYear: number): string {
  return MONTH_NAMES[lang][month - 1] + (year === thisYear ? "" : ` ${year}`);
}

/** "29 Dec", with the year when it is not this year's. */
export function shortDate(at: number, lang: Lang, thisYear: number): string {
  const date = new Date(at);
  return date.toLocaleDateString(lang === "pl" ? "pl-PL" : "en-GB", {
    day: "numeric",
    month: "short",
    year: date.getFullYear() === thisYear ? undefined : "numeric",
  });
}

/** Anonymous Gregorian algorithm (Meeus/Jones/Butcher). */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function shift(year: number, month: number, day: number, days: number): string {
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return dayKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

const holidayCache = new Map<number, Set<string>>();

/** Polish public holidays (dni ustawowo wolne od pracy). Christmas Eve is one since 2025. */
export function polishHolidays(year: number): Set<string> {
  const cached = holidayCache.get(year);
  if (cached) return cached;

  const fixed: [number, number][] = [
    [1, 1],
    [1, 6],
    [5, 1],
    [5, 3],
    [8, 15],
    [11, 1],
    [11, 11],
    [12, 25],
    [12, 26],
  ];
  if (year >= 2025) fixed.push([12, 24]);

  const days = new Set(fixed.map(([m, d]) => dayKey(year, m, d)));
  const easter = easterSunday(year);
  for (const offset of [0, 1, 49, 60]) {
    days.add(shift(year, easter.month, easter.day, offset));
  }
  holidayCache.set(year, days);
  return days;
}

export function isDayOff(year: number, month: number, day: number): boolean {
  return weekday(year, month, day) === 0 || polishHolidays(year).has(dayKey(year, month, day));
}
