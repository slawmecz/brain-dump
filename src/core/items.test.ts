import { describe, expect, it } from "vitest";
import { itemMonths, itemsOf, showTally, statRows, yearTally } from "./items";
import type { PageOf } from "./layout";
import { Sheet } from "./sheet";

const training: PageOf<"items"> = {
  id: "training",
  kind: "items",
  title: "Trening",
  groups: [
    { id: "races", label: "Zawody" },
    { id: "practice", label: "Ćwiczenia" },
    { id: "drills", label: "Technika" },
  ],
  stats: [
    { label: "Dni", fn: "days", at: "top" },
    { label: "Godziny", fn: "sum", parts: [["practice", "drills"], ["races"]] },
  ],
};

function sheetWith(rows: Record<string, Record<string, string>>) {
  const sheet = new Sheet();
  for (const [row, cells] of Object.entries(rows)) {
    for (const [col, value] of Object.entries(cells)) sheet.set("training", row, col, value);
  }
  return sheet;
}

describe("items", () => {
  it("lists items by group, then by order, then as they were added", () => {
    const sheet = sheetWith({
      a: { name: "Interwały", group: "practice" },
      b: { name: "Bieg 10 km", group: "races" },
      c: { name: "Rozgrzewka", group: "practice", order: "1" },
      d: { group: "practice", "2027-01-02": "×" },
      e: { name: "Stary wpis", group: "gone" },
      f: { name: "Ukryta", hidden: "1" },
    });
    expect(itemsOf(training, sheet).map((i) => i.name)).toEqual([
      "Bieg 10 km",
      "Stary wpis",
      "Rozgrzewka",
      "Interwały",
      "",
    ]);
  });

  it("sums up a month the way it was written", () => {
    const marks = yearTally(
      new Map([
        ["2027-12-01", "×"],
        ["2027-12-09", "×"],
      ]),
      2027,
    )[12];
    const pool = yearTally(new Map([["2027-12-06", "5"]]), 2027)[12];
    const runs = yearTally(
      new Map([
        ["2027-08-02", "10"],
        ["2027-08-05", "x"],
        ["2027-08-09", "5,5"],
      ]),
      2027,
    )[8];
    expect(showTally(marks, "auto", "pl")).toBe("2");
    expect(showTally(pool, "auto", "pl")).toBe("1/5");
    expect(showTally(runs, "auto", "pl")).toBe("3/15,5");
    expect(showTally(runs, "sum", "pl")).toBe("15,5");
    expect(showTally(runs, "count", "pl")).toBe("3");
    expect(showTally(runs, "last", "pl")).toBe("5,5");
    expect(showTally(yearTally(new Map(), 2027)[1], "auto", "pl")).toBe("");
  });

  it("shows book progress as pages this month over pages so far", () => {
    const cells = new Map([
      ["2027-02-03", "30"],
      ["2027-03-01", "20"],
      ["2027-03-15", "30"],
      ["2027-05-02", "100"],
    ]);
    const item = { id: "x", name: "Książka", group: "", show: "progress", order: 0 };
    const months = itemMonths(item, cells, 2027, "pl");
    expect(months.slice(0, 6)).toEqual(["180", "", "30/30", "50/80", "", "100/180"]);
  });

  it("counts active days and splits hours into practice+races", () => {
    const sheet = sheetWith({
      r1: { name: "Bieg 10 km", group: "races", "2027-02-14": "4" },
      p1: { name: "Interwały", group: "practice", "2027-02-01": "2", "2027-02-14": "1" },
      d1: { name: "Skip A", group: "drills", "2027-02-03": "×", "2027-02-05": "7" },
      jan: { name: "Rozgrzewka", group: "practice", "2027-01-10": "3" },
    });
    const items = itemsOf(training, sheet);
    const [days, hours] = statRows(training, sheet, items, 2027, 2, "pl");
    expect(days.months.slice(0, 3)).toEqual(["5", "1", "4"]);
    expect(hours.months.slice(0, 3)).toEqual(["13+4", "3", "10+4"]);
    expect(hours.days[13]).toBe("1+4");
    expect(hours.days[2]).toBe("");
    expect(hours.days).toHaveLength(28);
  });

  it("leaves ratings and pages out of the hours but counts their days", () => {
    const sheet = sheetWith({
      p1: { name: "Taktyka", group: "practice", "2027-03-02": "2" },
      elo: { name: "Ranking", group: "practice", show: "last", "2027-03-02": "1630" },
      book: { name: "Końcówki", group: "drills", show: "progress", "2027-03-05": "40" },
    });
    const items = itemsOf(training, sheet);
    const [days, hours] = statRows(training, sheet, items, 2027, 3, "pl");
    expect(days.months[3]).toBe("2");
    expect(hours.months[3]).toBe("2");
    expect(hours.days[1]).toBe("2");
  });
});
