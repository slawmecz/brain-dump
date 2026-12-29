import { describe, expect, it } from "vitest";
import { dayKey, daysInMonth } from "./dates";
import { monthTable } from "./days";
import type { PageOf } from "./layout";
import { Sheet } from "./sheet";

const work: PageOf<"days"> = {
  id: "work",
  kind: "days",
  title: "Praca",
  fields: [
    { id: "start", label: "Start", type: "time" },
    {
      id: "hours",
      label: "Godz.",
      type: "number",
      top: [{ fn: "avg", per: "days", round: 0.5, unit: "h" }],
      bottom: [{ fn: "sum", vs: "plan" }],
    },
    { id: "total", label: "Narast.", formula: "hours", running: true },
    { id: "plan", label: "Plan", formula: "5 * day" },
  ],
};

const longAgo = { year: 2030, month: 1, day: 1 };

/** Spreads a month's total over its first days, 5 hours a day, the rest on the last one. */
function fillMonth(sheet: Sheet, year: number, month: number, total: number) {
  let left = total;
  for (let day = 1; left > 0; day++) {
    const hours = Math.min(5, left);
    sheet.set("work", dayKey(year, month, day), "hours", String(hours));
    left -= hours;
  }
}

describe("work hours against a plan of 5 a day", () => {
  it.each([
    [1, 120, "4 h", "120 (-35)"],
    [2, 84, "3 h", "84 (-56)"],
    [3, 150, "5 h", "150 (-5)"],
    [4, 45, "1,5 h", "45 (-105)"],
  ])("month %i: %d hours give %s on top and %s below", (month, total, top, bottom) => {
    const sheet = new Sheet();
    fillMonth(sheet, 2027, month, total);
    const table = monthTable(work, sheet, 2027, month, longAgo, "pl");
    expect(table.top).toEqual([["", top, "", ""]]);
    expect(table.bottom).toEqual([["", bottom, "", ""]]);
  });

  it("shows running totals and the plan only on days with an entry", () => {
    const sheet = new Sheet();
    sheet.set("work", "2027-01-04", "start", "13:30");
    sheet.set("work", "2027-01-04", "hours", "4");
    sheet.set("work", "2027-01-08", "hours", "4,5");
    const rows = monthTable(work, sheet, 2027, 1, longAgo, "pl").rows;
    expect(rows[3].values).toEqual(["13:30", "4", "4", "20"]);
    expect(rows[4].values).toEqual(["", "", "", ""]);
    expect(rows[7].values).toEqual(["", "4,5", "8,5", "40"]);
  });

  it("measures the current month against the days so far", () => {
    const sheet = new Sheet();
    for (let day = 1; day <= 10; day++) sheet.set("work", dayKey(2027, 3, day), "hours", "4");
    const table = monthTable(work, sheet, 2027, 3, { year: 2027, month: 3, day: 10 }, "pl");
    expect(table.top[0][1]).toBe("4 h");
    expect(table.bottom[0][1]).toBe("40 (-10)");
  });

  it("shows a plus when ahead of the plan", () => {
    const sheet = new Sheet();
    for (let day = 1; day <= 10; day++) sheet.set("work", dayKey(2027, 3, day), "hours", "6");
    const table = monthTable(work, sheet, 2027, 3, { year: 2027, month: 3, day: 10 }, "pl");
    expect(table.bottom[0][1]).toBe("60 (+10)");
  });

  it("leaves empty months empty instead of writing zeros", () => {
    const table = monthTable(work, new Sheet(), 2027, 2, longAgo, "pl");
    expect(table.rows).toHaveLength(daysInMonth(2027, 2));
    expect(table.top).toEqual([["", "", "", ""]]);
    expect(table.bottom).toEqual([["", "", "", ""]]);
  });

  it("marks Sundays and holidays", () => {
    const rows = monthTable(work, new Sheet(), 2027, 1, longAgo, "pl").rows;
    expect(rows.filter((r) => r.off).map((r) => r.day)).toEqual([1, 3, 6, 10, 17, 24, 31]);
  });
});

describe("sleep", () => {
  const sleep: PageOf<"days"> = {
    id: "sleep",
    kind: "days",
    title: "Sen",
    fields: [
      { id: "wake", label: "Pobudka", type: "time" },
      { id: "bed", label: "Łóżko", type: "time" },
      { id: "dream", label: "•", type: "mark", bottom: [{ fn: "count" }] },
      { id: "coffee", label: "Kawa", type: "mark", bottom: [{ fn: "sum", unit: "×" }] },
      { id: "nap", label: "Drzemka", type: "mark", bottom: [{ fn: "count" }] },
    ],
  };

  it("adds up marks written as numbers or letters and counts the others", () => {
    const sheet = new Sheet();
    sheet.set("sleep", "2027-01-01", "wake", "10");
    sheet.set("sleep", "2027-01-01", "coffee", "2x");
    sheet.set("sleep", "2027-01-02", "coffee", "k");
    sheet.set("sleep", "2027-01-02", "nap", "d");
    sheet.set("sleep", "2027-01-03", "coffee", "3");
    sheet.set("sleep", "2027-01-03", "dream", "•");
    const table = monthTable(sleep, sheet, 2027, 1, longAgo, "pl");
    expect(table.bottom).toEqual([["", "", "1", "6 ×", "1"]]);
    expect(table.rows[0].values.slice(0, 2)).toEqual(["10", ""]);
  });

  it("averages bedtimes around midnight and leaves plain times alone", () => {
    const page: PageOf<"days"> = {
      ...sleep,
      fields: [
        { id: "wake", label: "Pobudka", type: "time", bottom: [{ fn: "avg" }] },
        { id: "bed", label: "Łóżko", type: "time", bottom: [{ fn: "avg" }] },
      ],
    };
    const sheet = new Sheet();
    for (const [day, wake, bed] of [
      ["01", "6:00", "23:00"],
      ["02", "6:00", "0:30"],
      ["03", "9:00", ""],
    ]) {
      sheet.set("sleep", `2027-01-${day}`, "wake", wake);
      if (bed) sheet.set("sleep", `2027-01-${day}`, "bed", bed);
    }
    expect(monthTable(page, sheet, 2027, 1, longAgo, "pl").bottom).toEqual([["7:00", "23:45"]]);
  });
});

describe("clients", () => {
  const office: PageOf<"days"> = {
    id: "office",
    kind: "days",
    title: "Klienci",
    fields: [
      { id: "paid", label: "Wpłaty", type: "number" },
      { id: "day_total", label: "Suma", formula: "paid", bottom: [{ fn: "sum", unit: "zł" }] },
      { id: "clients", label: "Klienci", type: "number", bottom: [{ fn: "sum" }, { fn: "ytd" }] },
    ],
  };

  it("sums several payments a day and keeps a running average of clients", () => {
    const sheet = new Sheet();
    sheet.set("office", "2027-01-05", "paid", "250+400");
    sheet.set("office", "2027-01-05", "clients", "2");
    sheet.set("office", "2027-01-20", "paid", "1 200");
    sheet.set("office", "2027-01-20", "clients", "1");
    [4, 2, 7, 3, 5].forEach((clients, i) => {
      sheet.set("office", dayKey(2027, i + 2, 10), "clients", String(clients));
    });

    const jan = monthTable(office, sheet, 2027, 1, longAgo, "pl");
    expect(jan.rows[4].values).toEqual(["250+400", "650", "2"]);
    expect(jan.bottom).toEqual([
      ["", "1\u00a0850 zł", "3"],
      ["", "", "3/3"],
    ]);

    const jun = monthTable(office, sheet, 2027, 6, longAgo, "pl");
    expect(jun.bottom[1][2]).toBe("24/4");
  });
});

describe("names that every object has", () => {
  it("reads a column called constructor as that column", () => {
    const page: PageOf<"days"> = {
      id: "odd",
      kind: "days",
      title: "Odd",
      fields: [
        { id: "constructor", label: "A", type: "number" },
        { id: "double", label: "B", formula: "constructor * 2" },
      ],
    };
    const sheet = new Sheet();
    sheet.set("odd", "2027-01-04", "constructor", "4");
    const rows = monthTable(page, sheet, 2027, 1, longAgo, "pl").rows;
    expect(rows[3].values).toEqual(["4", "8"]);
  });
});
