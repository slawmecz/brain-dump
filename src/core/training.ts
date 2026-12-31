import type { Lang } from "./dates.ts";
import type { JournalField, PageOf, Section } from "./layout.ts";
import { columnTotal, entriesOf } from "./project.ts";
import type { Sheet } from "./sheet.ts";
import { formatNumber } from "./values.ts";

/**
 * The Sport template's box of what was trained. Ids that come from a template never change and
 * boxes made by hand get ids of their own, so a project has it only from that template.
 */
export const TRAINING = "training";
/** The Sport template's section of records, in either language. */
const RECORDS = new Set(["rekordy", "records"]);

/** How a day off is written. It is no part trained, and a day with only that is no training. */
const REST = new Set(["rest", "rest day", "day off", "odpoczynek", "wolne", "dzień wolny"]);

// A comma between digits is part of a number, as in "1,5 h".
function pieces(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[;+/&\n]|,(?!\d)|(?<!\d),|\s(?:i|oraz|and)\s/)
    .map((part) => part.trim().replace(/\s+/g, " "))
    .filter(Boolean);
}

const isRest = (part: string) => REST.has(part.replace(/[.!]+$/, ""));

/**
 * How long or how far a part says it went: "40min", "1,5 h", "1:30 h", "5 km". A number alone is
 * neither.
 */
const AMOUNT =
  /(?<![\p{N}.,:])(\d+(?:[.,:]\d+)?)\s*(minutes|minute|minuty|minuta|minut|mins|min|hours|hour|hrs|hr|h|godziny|godzina|godzin|godz|km)(?![\p{L}\p{N}])/gu;
const HOURS = new Set(["hours", "hour", "hrs", "hr", "h", "godziny", "godzina", "godzin", "godz"]);

/** A part of a day's training: what was done, and how long and how far when it says. */
export interface Activity {
  /** "rowing 40min" and "Rowing (slow) 30 min" are both rowing. */
  name: string;
  minutes: number;
  km: number;
}

const joined = (words: string[]) => words.join(" ").replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");

/**
 * What a part says was done, and for how long and how far. The name is what comes before its
 * first number, as "bench press" in "bench press 80 kg", or else its words without numbers.
 */
function activityOf(part: string): Activity {
  let minutes = 0;
  let km = 0;
  const left = part.replace(AMOUNT, (_, value: string, unit: string) => {
    const [whole, sixtieths] = value.split(":");
    const amount = Number(whole.replace(",", ".")) + Number(sixtieths ?? 0) / 60;
    if (unit === "km") km += amount;
    else minutes += HOURS.has(unit) ? amount * 60 : amount;
    return " ";
  });
  const words = left
    .replace(/\([^)]*\)?/g, " ")
    .split(" ")
    .filter(Boolean);
  const number = words.findIndex((word) => /\d/.test(word));
  const name =
    joined(number < 0 ? words : words.slice(0, number)) ||
    joined(words.filter((word) => !/\d/.test(word)));
  return { name, minutes, km };
}

/** A day's training as its parts: "back and biceps" is back and biceps. */
export function partsOf(text: string): Activity[] {
  return pieces(text)
    .map(activityOf)
    .filter(({ name }) => name && name.split(" ").length <= 3 && !isRest(name));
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

/** A part trained in a period: on how many days, and the minutes and kilometres written with it. */
export interface Part extends Activity {
  days: number;
}

export interface Period {
  /** Days with something in a column of training (see trains), but not a day off. */
  days: number;
  /**
   * Each number column's sum or average. An average also has how much it changed from the
   * period before's, or null when that period has no reading.
   */
  totals: { field: JournalField; value: number; change: number | null }[];
  /** What the text columns of training hold, each part once a day, most days first. */
  parts: Part[];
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
  const found = new Map<string, Part>();
  let trained = 0;
  for (const day of days) {
    const named = new Set<string>();
    let counted = false;
    for (const field of fields.filter(trains)) {
      const text = sheet.get(page, day, field.id);
      if (text === "" || (field.type === "text" && dayOff(text))) continue;
      counted = true;
      if (field.type !== "text") continue;
      for (const { name, minutes, km } of partsOf(text)) {
        const part = found.get(name) ?? { name, days: 0, minutes: 0, km: 0 };
        if (!named.has(name)) part.days++;
        named.add(name);
        part.minutes += minutes;
        part.km += km;
        found.set(name, part);
      }
    }
    if (counted) trained++;
  }
  const totals = fields.flatMap((field) => {
    const value = columnTotal(sheet, page, field, days, lang);
    if (value === null) return [];
    const earlier = field.total === "avg" ? columnTotal(sheet, page, field, before, lang) : null;
    return [{ field, value, change: earlier === null ? null : value - earlier }];
  });
  const parts = [...found.values()].sort(
    (a, b) => b.days - a.days || a.name.localeCompare(b.name, lang),
  );
  return { days: trained, totals, parts };
}

/**
 * A part as the summary shows it: the minutes and kilometres written with it added up, as
 * "rowing 70 min", or the days it was trained on when it has none, as "abs 9".
 */
export function partText({ name, days, minutes, km }: Part, lang: Lang): string {
  const amounts = [
    ...(Math.round(minutes) ? [`${formatNumber(Math.round(minutes), lang)} min`] : []),
    ...(km ? [`${formatNumber(km, lang, { decimals: 1 })} km`] : []),
  ];
  return `${name} ${amounts.join(", ") || days}`;
}

/** A text's words as typos are looked for in them: of 4 to 40 letters, without digits. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 4 && word.length <= 40 && !/\p{N}/u.test(word));
}

/** On how many of the days each word was written, in any of the columns. */
export function wordsUsed(sheet: Sheet, page: string, fields: JournalField[], days: string[]) {
  const used = new Map<string, number>();
  for (const day of days) {
    for (const word of new Set(fields.flatMap((f) => wordsOf(sheet.get(page, day, f.id))))) {
      used.set(word, (used.get(word) ?? 0) + 1);
    }
  }
  return used;
}

/** How many letters to add, take away, change or swap with the next to make one word the other. */
function distance(a: string, b: string): number {
  const d = [...Array(a.length + 1)].map((_, i) => [...Array(b.length + 1)].map((_, j) => i || j));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const change = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + change);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/**
 * The words of a text that look mistyped, each with the word it may be: written on one day
 * only, and a letter from a word written on two days or more ("sholders" for "shoulders"), or
 * two letters when it is long. A short word keeps its first letter, so "dips" is not "hips".
 */
export function typosIn(text: string, used: Map<string, number>) {
  const found: { word: string; fix: string }[] = [];
  for (const word of new Set(wordsOf(text))) {
    if ((used.get(word) ?? 0) > 1) continue;
    const most = word.length >= 8 ? 2 : 1;
    let best = { fix: "", far: most + 1, days: 0 };
    for (const [known, days] of used) {
      if (days < 2 || Math.abs(known.length - word.length) > most) continue;
      if (word.length < 6 && known[0] !== word[0]) continue;
      const far = distance(word, known);
      if (far > most) continue;
      if (far < best.far || (far === best.far && days > best.days))
        best = { fix: known, far, days };
    }
    if (best.fix) found.push({ word, fix: best.fix });
  }
  return found;
}

/** The text with a word changed to the one suggested, in capitals where the word had them. */
export function fixWord(text: string, word: string, fix: string): string {
  return text.replace(
    new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, "giu"),
    (typed) => {
      if (typed === typed.toUpperCase()) return fix.toUpperCase();
      if (typed[0] === typed[0].toUpperCase()) return fix[0].toUpperCase() + fix.slice(1);
      return fix;
    },
  );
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
