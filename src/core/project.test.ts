import { describe, expect, it } from "vitest";
import type { JournalField } from "./layout";
import {
  columnTotal,
  entriesOf,
  journalDays,
  monthDays,
  rowTime,
  weekOf,
  withLinks,
} from "./project";
import { newRowId, Sheet } from "./sheet";

/** A Tuesday. */
const today = { year: 2026, month: 12, day: 29 };

const run: JournalField = { id: "run", label: "Bieg", type: "number", unit: "km", total: "sum" };
const weight: JournalField = { id: "weight", label: "Waga", type: "number", total: "avg" };
const training: JournalField = { id: "training", label: "Trening", type: "text" };

describe("a project's notes", () => {
  it("lists a section's entries newest first, dated by their ids", () => {
    const sheet = new Sheet();
    const monday = Date.UTC(2026, 11, 28, 9);
    const tuesday = Date.UTC(2026, 11, 29, 9);
    const older = newRowId(monday);
    const newer = newRowId(tuesday);
    sheet.set("thesis", `found/${older}`, "title", "Opacity reset hurts thin parts");
    sheet.set("thesis", `found/${newer}`, "title", "Loader bug");
    sheet.set("thesis", `found/${newer}`, "text", "The coordinate convention.");
    sheet.set("thesis", `reading/${newer}`, "title", "Another section");
    sheet.set("thesis", "2026-12-29", "hours", "3");

    expect(entriesOf(sheet, "thesis", "found")).toEqual([
      {
        row: `found/${newer}`,
        title: "Loader bug",
        text: "The coordinate convention.",
        at: tuesday,
      },
      { row: `found/${older}`, title: "Opacity reset hurts thin parts", text: "", at: monday },
    ]);
    // A cleared entry has no cells left.
    sheet.set("thesis", `found/${older}`, "title", "");
    expect(entriesOf(sheet, "thesis", "found").map((e) => e.title)).toEqual(["Loader bug"]);
    expect(rowTime("a1")).toBe(0);
  });

  it("shows every day of this week and the last, and other days only when they hold something", () => {
    const sheet = new Sheet();
    sheet.set("sport", "2026-12-01", "training", "legs");
    sheet.set("sport", "2026-11-30", "weight", "82");
    sheet.set("sport", "2026-11-03", "run", "5K");
    sheet.set("sport", "2026-12-30", "run", "10");
    sheet.set("sport", "2027-01-02", "weight", "81");

    expect(journalDays(sheet, "sport", ["training", "run"], today)).toEqual({
      later: ["2026-12-30"],
      recent: [
        "2026-12-29",
        "2026-12-28",
        "2026-12-27",
        "2026-12-26",
        "2026-12-25",
        "2026-12-24",
        "2026-12-23",
        "2026-12-22",
        "2026-12-21",
      ],
      older: ["2026-12-01", "2026-11-03"],
    });
    expect(weekOf(today)).toEqual(
      monthDays(2026, 12).slice(27).concat("2027-01-01", "2027-01-02", "2027-01-03"),
    );
  });

  it("leaves out the empty days before the first day, but not days that hold something", () => {
    const sheet = new Sheet();
    sheet.set("thesis", "2026-12-23", "text", "read two papers");
    sheet.set("thesis", "2027-01-02", "hours", "2");
    const columns = ["hours", "text"];

    expect(journalDays(sheet, "thesis", columns, today, "2027-01-01")).toEqual({
      later: ["2027-01-02"],
      recent: [],
      older: ["2026-12-23"],
    });
    const newYear = { year: 2027, month: 1, day: 1 };
    expect(journalDays(sheet, "thesis", columns, newYear, "2027-01-01")).toEqual({
      later: ["2027-01-02"],
      recent: ["2027-01-01"],
      older: ["2026-12-23"],
    });
    // A first day more than a week back changes nothing.
    expect(journalDays(sheet, "thesis", columns, today, "2026-12-01")).toEqual(
      journalDays(sheet, "thesis", columns, today),
    );
  });

  it("adds up a week or a month of a column, or averages it, reading numbers as tables do", () => {
    const sheet = new Sheet();
    sheet.set("sport", "2026-12-28", "run", "5K slow pace");
    sheet.set("sport", "2026-12-29", "run", "10");
    sheet.set("sport", "2026-12-30", "run", "run 5K");
    sheet.set("sport", "2026-12-21", "run", "8");
    sheet.set("sport", "2026-12-28", "weight", "81,4");
    sheet.set("sport", "2026-12-29", "weight", "81,8");
    sheet.set("sport", "2026-12-29", "training", "back and biceps");

    expect(columnTotal(sheet, "sport", run, weekOf(today), "pl")).toBe(15);
    expect(columnTotal(sheet, "sport", run, monthDays(2026, 12), "pl")).toBe(23);
    expect(columnTotal(sheet, "sport", weight, monthDays(2026, 12), "pl")).toBeCloseTo(81.6);
    expect(columnTotal(sheet, "sport", weight, monthDays(2026, 12), "en")).toBeCloseTo(81.6);
    expect(columnTotal(sheet, "sport", run, monthDays(2026, 11), "pl")).toBeNull();
    expect(columnTotal(sheet, "sport", training, weekOf(today), "pl")).toBeNull();
  });

  it("links web addresses only, and leaves the end of a sentence out of them", () => {
    expect(withLinks("Code: https://example.org/code, runs: http://example.org/runs/41.")).toEqual([
      "Code: ",
      { href: "https://example.org/code" },
      ", runs: ",
      { href: "http://example.org/runs/41" },
      ".",
    ]);
    expect(withLinks("(see https://en.wikipedia.org/wiki/Splat_(film))")).toEqual([
      "(see ",
      { href: "https://en.wikipedia.org/wiki/Splat_(film)" },
      ")",
    ]);
    const unsafe = "javascript:alert(1) data:text/html,x ftp://example.org file:///c:/x";
    expect(withLinks(unsafe)).toEqual([unsafe]);
    expect(withLinks("")).toEqual([]);
  });

  it("cuts a note of 100,000 characters into parts at once, whatever it holds", () => {
    for (const tail of [".".repeat(99_990) + "b", ").".repeat(49_995)]) {
      const start = performance.now();
      const parts = withLinks(`https://a${tail}`);
      expect(performance.now() - start).toBeLessThan(200);
      expect(parts[0]).toEqual({ href: "https://a" });
      expect(parts.slice(1).join("")).toBe(tail);
    }
  });
});
