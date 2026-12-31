import { describe, expect, it } from "vitest";
import { addDays, monthDays, weekOf } from "./project";
import { newRowId, Sheet } from "./sheet";
import { builtInTemplates, projectFrom } from "./starters";
import { dayOff, newestRecords, partsOf, periodOf, recordsOf, trainingWritten } from "./training";

const sport = projectFrom(
  builtInTemplates("pl").find((t) => t.id === "sport")!,
  "sport",
);
const journal = sport.sections[0];

/** Six weeks of training, written the way people write it. */
function trained() {
  const sheet = new Sheet();
  const day = (row: string, training: string, run: string, weight: string) => {
    if (training) sheet.set("sport", row, "training", training);
    if (run) sheet.set("sport", row, "run", run);
    if (weight) sheet.set("sport", row, "weight", weight);
  };
  day("2026-11-28", "", "", "83");
  day("2026-12-01", "nogi", "5", "82,6");
  day("2026-12-21", "plecy i biceps", "", "82");
  day("2026-12-23", "Nogi, pośladki", "5K slow pace", "");
  // A run alone is a day of training too; a weight alone is not.
  day("2026-12-26", "", "10 km", "");
  day("2026-12-28", "plecy, biceps", "", "81,6");
  day("2026-12-29", "back and biceps, then a long stretch for the shoulders", "run 5K", "81,4");
  // Another page's lines are not this project's.
  sheet.set("other", "2026-12-29", "training", "nogi");
  return sheet;
}

const summed = (period: ReturnType<typeof periodOf>) =>
  period.totals.map(({ field, value, change }) => [
    field.id,
    Math.round(value * 10) / 10,
    change === null ? null : Math.round(change * 10) / 10,
  ]);

describe("a summary of training", () => {
  it("cuts a day's training into the parts trained", () => {
    expect(partsOf("plecy i biceps")).toEqual(["plecy", "biceps"]);
    expect(partsOf("Nogi, pośladki; przedramiona + klatka/triceps & łydki")).toEqual([
      "nogi",
      "pośladki",
      "przedramiona",
      "klatka",
      "triceps",
      "łydki",
    ]);
    expect(partsOf("back and biceps, then a long stretch for the shoulders")).toEqual([
      "back",
      "biceps",
    ]);
    expect(partsOf("  górna   część pleców\nnogi oraz pośladki")).toEqual([
      "górna część pleców",
      "nogi",
      "pośladki",
    ]);
    // Only "i", "oraz" and "and" standing alone cut a part.
    expect(partsOf("biegi interwałowe")).toEqual(["biegi interwałowe"]);
    expect(partsOf("handstand")).toEqual(["handstand"]);
    expect(partsOf("")).toEqual([]);
  });

  it("counts the days, adds up the runs and compares the weight with the week before", () => {
    const sheet = trained();
    const today = { year: 2026, month: 12, day: 29 };
    const weeks = [0, -7, -14].map((n) => weekOf(addDays(today, n)));

    const week = periodOf(sheet, "sport", journal, weeks[0], weeks[1], "pl");
    expect(week.days).toBe(2);
    // "run 5K" can't be read as a number, so the week has no run total.
    expect(summed(week)).toEqual([["weight", 81.5, -0.5]]);
    expect(week.parts).toEqual([
      ["biceps", 2],
      ["back", 1],
      ["plecy", 1],
    ]);

    // The week before it has no weight, so nothing to compare.
    const last = periodOf(sheet, "sport", journal, weeks[1], weeks[2], "pl");
    expect(last.days).toBe(3);
    expect(summed(last)).toEqual([
      ["run", 15, null],
      ["weight", 82, null],
    ]);
    expect(last.parts).toEqual([
      ["biceps", 1],
      ["nogi", 1],
      ["plecy", 1],
      ["pośladki", 1],
    ]);
  });

  it("does the same for a month against the month before", () => {
    const sheet = trained();
    const [december, november, october] = [12, 11, 10].map((m) => monthDays(2026, m));
    const month = periodOf(sheet, "sport", journal, december, november, "pl");
    expect(month.days).toBe(6);
    expect(summed(month)).toEqual([
      ["run", 20, null],
      ["weight", 81.9, -1.1],
    ]);
    expect(month.parts).toEqual([
      ["biceps", 3],
      ["nogi", 2],
      ["plecy", 2],
      ["back", 1],
      ["pośladki", 1],
    ]);

    const before = periodOf(sheet, "sport", journal, november, october, "pl");
    expect(before.days).toBe(0);
    expect(before.parts).toEqual([]);
    expect(summed(before)).toEqual([["weight", 83, null]]);

    // Average against average, not the last reading against the last one.
    const more = new Sheet();
    more.set("sport", "2026-11-10", "weight", "84");
    more.set("sport", "2026-11-20", "weight", "83");
    more.set("sport", "2026-12-05", "weight", "82,9");
    more.set("sport", "2026-12-20", "weight", "83,3");
    expect(summed(periodOf(more, "sport", journal, december, november, "pl"))).toEqual([
      ["weight", 83.1, -0.4],
    ]);

    // A part written twice on a day counts once.
    const twice = new Sheet();
    twice.set("sport", "2026-12-28", "training", "nogi, pośladki, Nogi");
    expect(periodOf(twice, "sport", journal, december, november, "pl").parts).toEqual([
      ["nogi", 1],
      ["pośladki", 1],
    ]);

    const empty = periodOf(new Sheet(), "sport", journal, december, november, "pl");
    expect(empty).toEqual({ days: 0, totals: [], parts: [] });
  });

  it("counts a day off as no training, and its rest as no part", () => {
    expect(partsOf("REST")).toEqual([]);
    expect(partsOf("Dzień wolny")).toEqual([]);
    expect(partsOf("legs, rest.")).toEqual(["legs"]);
    // A rest of more words is something else that day.
    expect(partsOf("active rest")).toEqual(["active rest"]);

    const sheet = new Sheet();
    sheet.set("sport", "2026-12-14", "training", "REST");
    sheet.set("sport", "2026-12-15", "training", "odpoczynek");
    sheet.set("sport", "2026-12-16", "training", "legs, rest");
    // A run on a day off is still a run.
    sheet.set("sport", "2026-12-17", "training", "rest");
    sheet.set("sport", "2026-12-17", "run", "5 slow");
    const [december, november] = [12, 11].map((m) => monthDays(2026, m));
    const month = periodOf(sheet, "sport", journal, december, november, "pl");
    expect(month.days).toBe(2);
    expect(month.parts).toEqual([["legs", 1]]);
    expect(summed(month)).toEqual([["run", 5, null]]);
  });

  it("reads a day off only from a training of nothing but rest", () => {
    expect(dayOff("REST")).toBe(true);
    expect(dayOff("Odpoczynek")).toBe(true);
    expect(dayOff("legs, rest")).toBe(false);
    expect(dayOff("")).toBe(false);
  });

  it("offers a day off only to a day with no training written, a weight aside", () => {
    const written = (cells: Record<string, string>) =>
      trainingWritten(journal.fields!, (field) => cells[field] ?? "");
    expect(written({})).toBe(false);
    expect(written({ weight: "81,4" })).toBe(false);
    expect(written({ run: "5 slow" })).toBe(true);
    expect(written({ training: "nogi" })).toBe(true);
  });

  it("keeps the newest record of each exercise, whatever its letters' case", () => {
    const sheet = new Sheet();
    const add = (title: string, month: number, day: number) => {
      const row = `rekordy/${newRowId(Date.UTC(2026, month - 1, day, 18))}`;
      sheet.set("sport", row, "title", title);
      return row;
    };
    add("Wyciskanie 75 kg", 11, 20);
    add("Biceps 37 cm", 11, 25);
    add("wyciskanie 80 kg", 12, 12);
    add("Martwy ciąg: 120 kg", 12, 14);
    add("Pierwszy maraton", 12, 20);
    // An entry with only a text has no title to show.
    const untitled = add("", 12, 21);
    sheet.set("sport", untitled, "text", "Notatka bez tytułu");

    expect(recordsOf(sport)?.id).toBe("rekordy");
    expect(newestRecords(sheet, "sport", "rekordy")).toEqual([
      { title: "Pierwszy maraton", at: Date.UTC(2026, 11, 20, 18) },
      { title: "Martwy ciąg: 120 kg", at: Date.UTC(2026, 11, 14, 18) },
      { title: "wyciskanie 80 kg", at: Date.UTC(2026, 11, 12, 18) },
      { title: "Biceps 37 cm", at: Date.UTC(2026, 10, 25, 18) },
    ]);

    // A hidden section of records is left out, and other templates have none.
    const hidden = {
      ...sport,
      sections: sport.sections.map((s) =>
        s.kind === "notes" ? { ...s, hidden: true as const } : s,
      ),
    };
    expect(recordsOf(hidden)).toBeUndefined();
    const made = (lang: "pl" | "en", id: string) =>
      projectFrom(
        builtInTemplates(lang).find((t) => t.id === id)!,
        id,
      );
    expect(recordsOf(made("en", "sport"))?.id).toBe("records");
    expect(recordsOf(made("pl", "research"))).toBeUndefined();
    expect(recordsOf(made("pl", "blank"))).toBeUndefined();
  });

  it("reads an entry's title of 100,000 characters at once", () => {
    const sheet = new Sheet();
    const title = `a${" ".repeat(99_990)}b`;
    sheet.set("sport", `rekordy/${newRowId(Date.UTC(2026, 11, 20))}`, "title", title);
    const start = performance.now();
    expect(newestRecords(sheet, "sport", "rekordy")).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
