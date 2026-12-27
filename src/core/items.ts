import { dayKey, daysInMonth, type Lang } from "./dates.ts";
import type { Group, PageOf } from "./layout.ts";
import type { Cells, Sheet } from "./sheet.ts";
import { formatNumber, parseNumber } from "./values.ts";

/**
 * Items are the rows of a yearly table (sport, hobbies, events). Each item is a data row:
 * column "name" holds its label, "group" its section, "order" an optional position,
 * "show" how a month is summed up and "hidden" removes it from view (its data stays).
 * Day cells use the date as the column, e.g. "2027-03-15".
 */
export interface Item {
  id: string;
  name: string;
  group: string;
  show: string;
  order: number;
}

export function itemsOf(page: { id: string; groups?: Group[] }, sheet: Sheet): Item[] {
  const groups = page.groups ?? [];
  const items: Item[] = [];
  for (const [id, cells] of sheet.rows(page.id)) {
    if (cells.get("hidden")) continue;
    const group = cells.get("group") ?? "";
    items.push({
      id,
      name: cells.get("name") ?? "",
      group: groups.some((g) => g.id === group) ? group : (groups[0]?.id ?? ""),
      show: cells.get("show") || "auto",
      order: parseNumber(cells.get("order") ?? "") ?? Number.MAX_SAFE_INTEGER,
    });
  }
  const groupIndex = (id: string) => groups.findIndex((g) => g.id === id);
  return items.sort(
    (a, b) =>
      groupIndex(a.group) - groupIndex(b.group) ||
      a.order - b.order ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export interface Tally {
  count: number;
  sum: number;
  numbers: number;
  last: string;
  lastDay: string;
}

const emptyTally = (): Tally => ({ count: 0, sum: 0, numbers: 0, last: "", lastDay: "" });

/** One pass over an item's day cells: index 0 is the whole year, 1-12 the months. */
export function yearTally(cells: Cells, year: number, lang: Lang = "pl"): Tally[] {
  const out = Array.from({ length: 13 }, emptyTally);
  const prefix = `${year}-`;
  for (const [col, text] of cells) {
    if (col.length !== 10 || !col.startsWith(prefix)) continue;
    const number = parseNumber(text, lang);
    for (const t of [out[0], out[Number(col.slice(5, 7))]]) {
      t.count++;
      if (number !== null) {
        t.sum += number;
        t.numbers++;
      }
      if (col > t.lastDay) {
        t.last = text;
        t.lastDay = col;
      }
    }
  }
  return out;
}

/**
 * How a month is summed up for one item: the number of days by default, or
 * "days/total" when numbers were typed (runs with km, pool with hours),
 * "month/running total" for progress (pages of a book), or the last value (a rating).
 */
export function showTally(t: Tally, show: string, lang: Lang, runningTotal = t.sum): string {
  if (!t.count) return "";
  const fmt = (n: number) => formatNumber(n, lang);
  switch (show) {
    case "count":
      return fmt(t.count);
    case "sum":
      return fmt(t.numbers ? t.sum : t.count);
    case "last":
      return t.last;
    case "progress":
      return `${fmt(t.sum)}/${fmt(runningTotal)}`;
    default:
      return t.numbers ? `${fmt(t.count)}/${fmt(t.sum)}` : fmt(t.count);
  }
}

/** Month summaries for every item, with "progress" items carrying their total since January. */
export function itemMonths(item: Item, cells: Cells, year: number, lang: Lang): string[] {
  const tallies = yearTally(cells, year, lang);
  let running = 0;
  return tallies.map((t, m) => {
    if (m === 0)
      return item.show === "progress"
        ? t.count
          ? formatNumber(t.sum, lang)
          : ""
        : showTally(t, item.show, lang);
    running += t.sum;
    return showTally(t, item.show, lang, running);
  });
}

type Stat = NonNullable<PageOf<"items">["stats"]>[number];

export interface StatRow {
  stat: Stat;
  /** Index 0 is the whole year, 1-12 the months. */
  months: string[];
  /** One value per day of the chosen month. */
  days: string[];
}

function joinParts(parts: number[], lang: Lang): string {
  let end = parts.length;
  while (end > 0 && parts[end - 1] === 0) end--;
  return parts
    .slice(0, end)
    .map((p) => formatNumber(p, lang))
    .join("+");
}

export function statRows(
  page: PageOf<"items">,
  sheet: Sheet,
  items: Item[],
  year: number,
  month: number,
  lang: Lang,
): StatRow[] {
  const rows = sheet.rows(page.id);
  const n = daysInMonth(year, month);
  return (page.stats ?? []).map((stat) => {
    const parts = stat.parts?.length ? stat.parts : [items.map((i) => i.group)];
    const partOf = (item: Item) => parts.findIndex((p) => p.includes(item.group));
    const inStat = items.filter((item) => !stat.parts?.length || partOf(item) >= 0);

    const monthDays = Array.from({ length: 13 }, () => new Set<string>());
    const monthEntries = new Array(13).fill(0);
    const monthSums = Array.from({ length: 13 }, () => new Array(parts.length).fill(0));
    const dayEntries = new Array(n).fill(0);
    const daySums = Array.from({ length: n }, () => new Array(parts.length).fill(0));
    const prefix = `${year}-`;
    const selected = dayKey(year, month, 1).slice(0, 8);

    for (const item of inStat) {
      const part = Math.max(partOf(item), 0);
      // A rating or pages read are not hours: they count as days and entries, but not in sums.
      const adds = item.show !== "last" && item.show !== "progress";
      for (const [col, text] of rows.get(item.id) ?? []) {
        if (col.length !== 10 || !col.startsWith(prefix)) continue;
        const m = Number(col.slice(5, 7));
        const number = adds ? (parseNumber(text, lang) ?? 0) : 0;
        for (const i of [0, m]) {
          monthDays[i].add(col);
          monthEntries[i]++;
          monthSums[i][part] += number;
        }
        if (col.startsWith(selected)) {
          const d = Number(col.slice(8)) - 1;
          dayEntries[d]++;
          daySums[d][part] += number;
        }
      }
    }

    const fmt = (x: number) => (x ? formatNumber(x, lang) : "");
    if (stat.fn === "days") {
      return { stat, months: monthDays.map((s) => fmt(s.size)), days: new Array(n).fill("") };
    }
    if (stat.fn === "entries") {
      return { stat, months: monthEntries.map(fmt), days: dayEntries.map(fmt) };
    }
    return {
      stat,
      months: monthSums.map((p) => joinParts(p, lang)),
      days: daySums.map((p) => joinParts(p, lang)),
    };
  });
}
