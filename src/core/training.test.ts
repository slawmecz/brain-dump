import { describe, expect, it } from "vitest";
import { addDays, monthDays, weekOf } from "./project";
import { newRowId, Sheet } from "./sheet";
import { builtInTemplates, projectFrom } from "./starters";
import {
  dayOff,
  fixWord,
  newestRecords,
  partsOf,
  partText,
  periodOf,
  recordsOf,
  trainingWritten,
  typosIn,
  wordsUsed,
} from "./training";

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

const named = (text: string) => partsOf(text).map((part) => part.name);
const counted = (period: ReturnType<typeof periodOf>) =>
  period.parts.map(({ name, days }) => [name, days]);

const summed = (period: ReturnType<typeof periodOf>) =>
  period.totals.map(({ field, value, change }) => [
    field.id,
    Math.round(value * 10) / 10,
    change === null ? null : Math.round(change * 10) / 10,
  ]);

describe("a summary of training", () => {
  it("cuts a day's training into the parts trained", () => {
    expect(named("plecy i biceps")).toEqual(["plecy", "biceps"]);
    expect(named("Nogi, pośladki; przedramiona + klatka/triceps & łydki")).toEqual([
      "nogi",
      "pośladki",
      "przedramiona",
      "klatka",
      "triceps",
      "łydki",
    ]);
    expect(named("back and biceps, then a long stretch for the shoulders")).toEqual([
      "back",
      "biceps",
    ]);
    expect(named("  górna   część pleców\nnogi oraz pośladki")).toEqual([
      "górna część pleców",
      "nogi",
      "pośladki",
    ]);
    // Only "i", "oraz" and "and" standing alone cut a part.
    expect(named("biegi interwałowe")).toEqual(["biegi interwałowe"]);
    expect(named("handstand")).toEqual(["handstand"]);
    expect(named("")).toEqual([]);
  });

  it("counts the days, adds up the runs and compares the weight with the week before", () => {
    const sheet = trained();
    const today = { year: 2026, month: 12, day: 29 };
    const weeks = [0, -7, -14].map((n) => weekOf(addDays(today, n)));

    const week = periodOf(sheet, "sport", journal, weeks[0], weeks[1], "pl");
    expect(week.days).toBe(2);
    // "run 5K" can't be read as a number, so the week has no run total.
    expect(summed(week)).toEqual([["weight", 81.5, -0.5]]);
    expect(counted(week)).toEqual([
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
    expect(counted(last)).toEqual([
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
    expect(counted(month)).toEqual([
      ["biceps", 3],
      ["nogi", 2],
      ["plecy", 2],
      ["back", 1],
      ["pośladki", 1],
    ]);

    const before = periodOf(sheet, "sport", journal, november, october, "pl");
    expect(before.days).toBe(0);
    expect(counted(before)).toEqual([]);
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
    expect(counted(periodOf(twice, "sport", journal, december, november, "pl"))).toEqual([
      ["nogi", 1],
      ["pośladki", 1],
    ]);

    const empty = periodOf(new Sheet(), "sport", journal, december, november, "pl");
    expect(empty).toEqual({ days: 0, totals: [], parts: [] });
  });

  it("adds up the minutes and kilometres of a part, written on any day and in any way", () => {
    expect(partsOf("legs, rowing 40min")).toEqual([
      { name: "legs", minutes: 0, km: 0 },
      { name: "rowing", minutes: 40, km: 0 },
    ]);
    expect(partsOf("Rowing (slow) 1,5 h + bieg 5,5 km; 40min inclimbing")).toEqual([
      { name: "rowing", minutes: 90, km: 0 },
      { name: "bieg", minutes: 0, km: 5.5 },
      { name: "inclimbing", minutes: 40, km: 0 },
    ]);
    // A name ends at its first number, and other numbers are no minutes or kilometres.
    expect(partsOf("shoulders (stabilisation), 3x10 squats, bench press 80 kg x 5")).toEqual([
      { name: "shoulders", minutes: 0, km: 0 },
      { name: "squats", minutes: 0, km: 0 },
      { name: "bench press", minutes: 0, km: 0 },
    ]);
    expect(partsOf("plank 1:30 min, rowing 2000 m, run 5 km slow")).toEqual([
      { name: "plank", minutes: 1.5, km: 0 },
      { name: "rowing", minutes: 0, km: 0 },
      { name: "run slow", minutes: 0, km: 5 },
    ]);
    expect(partsOf("wiosłowanie 20 minut, godzina 1 godz.")).toEqual([
      { name: "wiosłowanie", minutes: 20, km: 0 },
      { name: "godzina", minutes: 60, km: 0 },
    ]);
    expect(named("40 min, Zurich rest:))) (until 3.11)")).toEqual(["zurich rest"]);

    const sheet = new Sheet();
    sheet.set("sport", "2026-12-01", "training", "legs, rowing 40min");
    sheet.set("sport", "2026-12-02", "training", "back, Rowing 30 min");
    // Written twice on a day: one day, and both times.
    sheet.set("sport", "2026-12-03", "training", "rowing 1 h, rowing 10 min, rowing 2 km");
    // Drawing 30 minutes on a Monday and 40 on a Tuesday is 70 minutes of drawing.
    sheet.set("sport", "2026-12-07", "training", "drawing 30 min");
    sheet.set("sport", "2026-12-08", "training", "Drawing 40min");
    const [december, november] = [12, 11].map((m) => monthDays(2026, m));
    const month = periodOf(sheet, "sport", journal, december, november, "en");
    expect(month.parts.map((part) => partText(part, "en"))).toEqual([
      "rowing 140 min, 2 km",
      "drawing 70 min",
      "back 1",
      "legs 1",
    ]);
    expect(partText({ name: "bieg", days: 2, minutes: 0, km: 12.5 }, "pl")).toBe("bieg 12,5 km");
    expect(partText({ name: "rower", days: 9, minutes: 1250, km: 0 }, "en")).toBe(
      "rower 1,250 min",
    );
    expect(partText({ name: "plank", days: 1, minutes: 0.2, km: 0 }, "pl")).toBe("plank 1");
  });

  it("counts a day of any text column of training, and puts its parts with the others", () => {
    const more = {
      ...journal,
      fields: [
        ...journal.fields!,
        { id: "martial_arts", label: "Treningi", type: "text" as const },
      ],
    };
    const sheet = new Sheet();
    sheet.set("sport", "2026-12-01", "martial_arts", "karate 1,5h");
    sheet.set("sport", "2026-12-02", "training", "KARATE, legs");
    sheet.set("sport", "2026-12-03", "martial_arts", "odpoczynek");
    sheet.set("sport", "2026-12-03", "weight", "81");
    const [december, november] = [12, 11].map((m) => monthDays(2026, m));
    const month = periodOf(sheet, "sport", more, december, november, "pl");
    expect(month.days).toBe(2);
    expect(month.parts.map((part) => partText(part, "pl"))).toEqual(["karate 90 min", "legs 1"]);
  });

  it("finds a word typed wrong, and the word written more often that it may be", () => {
    const sheet = new Sheet();
    const fields = journal.fields!;
    const day = (row: string, training: string, run = "") => {
      sheet.set("sport", row, "training", training);
      if (run) sheet.set("sport", row, "run", run);
    };
    day("2026-12-01", "Chest, shoulders, hips", "10 slow");
    day("2026-12-02", "chest, shoulders, shoulders, hips", "7 slow");
    day("2026-12-03", "back, sholders, chets, dips", "5 slwo");
    day("2026-12-04", "legs, shoulder");
    const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
    const used = wordsUsed(sheet, "sport", fields, days);
    // On how many days, not how many times; short words and numbers are no words here.
    expect(used.get("shoulders")).toBe(2);
    expect(used.get("slow")).toBe(2);
    expect(used.has("back")).toBe(true);
    expect(used.has("10")).toBe(false);

    expect(typosIn("back, sholders, chets, dips", used)).toEqual([
      { word: "sholders", fix: "shoulders" },
      { word: "chets", fix: "chest" },
    ]);
    expect(typosIn("5 slwo", used)).toEqual([{ word: "slwo", fix: "slow" }]);
    expect(typosIn("legs, shoulder", used)).toEqual([{ word: "shoulder", fix: "shoulders" }]);
    // Two letters wrong only in a long word.
    expect(typosIn("sholdres, cjeat", used)).toEqual([{ word: "sholdres", fix: "shoulders" }]);
    // A word written on two days is no typo, and a word written once is no fix.
    day("2026-12-05", "sholders");
    expect(typosIn("sholders", wordsUsed(sheet, "sport", fields, [...days, "2026-12-05"]))).toEqual(
      [],
    );
    expect(typosIn("bakc", used)).toEqual([]);
    expect(typosIn("", used)).toEqual([]);

    expect(fixWord("Back, Sholders, sholders.", "sholders", "shoulders")).toBe(
      "Back, Shoulders, shoulders.",
    );
    expect(fixWord("KARAET 1h", "karaet", "karate")).toBe("KARATE 1h");
    expect(fixWord("sholdersy sholders", "sholders", "shoulders")).toBe("sholdersy shoulders");
    expect(fixWord("Łydki, łydkki", "łydkki", "łydki")).toBe("Łydki, łydki");
  });

  it("looks for typos in a year of training at once", () => {
    const sheet = new Sheet();
    const days = [...Array(365)].map((_, i) => addDays({ year: 2026, month: 1, day: 1 }, i));
    const keys = days.map(({ year, month, day }) =>
      [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-"),
    );
    keys.forEach((key, i) => {
      sheet.set("sport", key, "training", `exercise${"abcdefghij"[i % 10]}word, rowing ${i} min`);
      sheet.set("sport", key, "run", `${i % 12} slow`);
    });
    sheet.set("sport", keys[0], "training", `${"a".repeat(100_000)} rowing`);
    const start = performance.now();
    const used = wordsUsed(sheet, "sport", journal.fields!, keys);
    for (const key of keys) typosIn(sheet.get("sport", key, "training"), used);
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("counts a day off as no training, and its rest as no part", () => {
    expect(named("REST")).toEqual([]);
    expect(named("Dzień wolny")).toEqual([]);
    expect(named("legs, rest.")).toEqual(["legs"]);
    // A rest of more words is something else that day.
    expect(named("active rest")).toEqual(["active rest"]);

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
    expect(counted(month)).toEqual([["legs", 1]]);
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
