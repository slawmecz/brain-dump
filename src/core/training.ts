import type { Lang } from "./dates.ts";
import type { JournalField, PageOf, Section } from "./layout.ts";
import { columnTotal, entriesOf } from "./project.ts";
import type { Sheet } from "./sheet.ts";

/**
 * The Sport template's box of what was trained. Ids that come from a template never change and
 * boxes made by hand get ids of their own, so a project has it only from that template.
 */
export const TRAINING = "training";
/** The Sport template's section of records, in either language. */
const RECORDS = new Set(["rekordy", "records"]);

/** How a day off is written. It is no part trained, and a day with only that is no training. */
const REST = new Set(["rest", "rest day", "day off", "odpoczynek", "wolne", "dzień wolny"]);

function pieces(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[,;+/&\n]|\s(?:i|oraz|and)\s/)
    .map((part) => part.trim().replace(/\s+/g, " "))
    .filter(Boolean);
}

const isRest = (part: string) => REST.has(part.replace(/[.!]+$/, ""));

/** A day's training as its parts: "back and biceps" is back and biceps. */
export function partsOf(text: string): string[] {
  return pieces(text).filter((part) => part.split(" ").length <= 3 && !isRest(part));
}

/** Whether a day's training says only that it was a day off, as "REST" or "odpoczynek". */
export function dayOff(text: string): boolean {
  const all = pieces(text);
  return all.length > 0 && all.every(isRest);
}

/** Whether a column is one of training: any but an average, such as the weight. */
export const trains = (field: JournalField) => field.total !== "avg";

/** Whether a day has training written: any of its boxes but an average, such as the weight. */
export function trainingWritten(fields: JournalField[], value: (field: string) => string) {
  return fields.some((f) => trains(f) && value(f.id) !== "");
}

export interface Period {
  /** Days with a training written (not a day off), or something in a column that adds up. */
  days: number;
  /**
   * Each number column's sum or average. An average also has how much it changed from the
   * period before's, or null when that period has no reading.
   */
  totals: { field: JournalField; value: number; change: number | null }[];
  /** How many days each part was trained, most first. */
  parts: [string, number][];
}

/** What a journal of training holds for the given days, against the period before them. */
export function periodOf(
  sheet: Sheet,
  page: string,
  journal: Section,
  days: string[],
  before: string[],
  lang: Lang,
): Period {
  const fields = journal.fields ?? [];
  const counts = new Map<string, number>();
  let trained = 0;
  for (const day of days) {
    const counted = fields.some((f) => {
      const text = sheet.get(page, day, f.id);
      if (f.id === TRAINING) return text !== "" && !dayOff(text);
      return f.total === "sum" && text !== "";
    });
    if (counted) trained++;
    for (const part of new Set(partsOf(sheet.get(page, day, TRAINING)))) {
      counts.set(part, (counts.get(part) ?? 0) + 1);
    }
  }
  const totals = fields.flatMap((field) => {
    const value = columnTotal(sheet, page, field, days, lang);
    if (value === null) return [];
    const earlier = field.total === "avg" ? columnTotal(sheet, page, field, before, lang) : null;
    return [{ field, value, change: earlier === null ? null : value - earlier }];
  });
  const parts = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], lang));
  return { days: trained, totals, parts };
}

/** The Sport template's section of records, when the project shows it. */
export function recordsOf(page: PageOf<"project">): Section | undefined {
  return page.sections.find((s) => s.kind === "notes" && !s.hidden && RECORDS.has(s.id));
}

/** The text without the spaces, colons and dashes it ends with ("Martwy ciąg: " is Martwy ciąg). */
function trimEnd(text: string): string {
  let end = text.length;
  while (end > 0 && /[\s:–-]/.test(text[end - 1])) end--;
  return text.slice(0, end);
}

/**
 * The newest entry of each exercise in a section of records, newest first. The exercise is
 * the title before its first digit, so "Wyciskanie 80 kg" is Wyciskanie.
 */
export function newestRecords(sheet: Sheet, page: string, section: string) {
  const seen = new Map<string, { title: string; at: number }>();
  for (const { title, at } of entriesOf(sheet, page, section)) {
    const name = trimEnd(title.split(/\d/)[0]).trim().toLowerCase();
    const exercise = name || title.trim().toLowerCase();
    if (exercise && !seen.has(exercise)) seen.set(exercise, { title: title.trim(), at });
  }
  return [...seen.values()];
}
