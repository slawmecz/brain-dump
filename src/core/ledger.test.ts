import { describe, expect, it } from "vitest";
import type { PageOf } from "./layout";
import { itemYear, ledgerCol, ledgerTotals } from "./ledger";
import { Sheet } from "./sheet";

const budget: PageOf<"ledger"> = {
  id: "budget",
  kind: "ledger",
  title: "Budżet",
  fields: [
    { id: "in", label: "Wpływy", type: "number" },
    { id: "out", label: "Wydatki", type: "number" },
  ],
  totals: [
    { id: "balance", label: "Bilans", formula: "in - out" },
    { id: "so_far", label: "Narastająco", formula: "in - out", running: true },
  ],
  chart: "balance",
};

describe("ledger", () => {
  it("adds up money in and out per month and keeps a running balance", () => {
    const sheet = new Sheet();
    sheet.set("budget", "food", ledgerCol(2027, 1, "out"), "10+10+5");
    sheet.set("budget", "food", ledgerCol(2027, 1, "in"), "12");
    sheet.set("budget", "car", ledgerCol(2027, 1, "out"), "50");
    sheet.set("budget", "car", ledgerCol(2027, 3, "in"), "200");

    const { fieldTotals, totals } = ledgerTotals(budget, sheet, ["food", "car"], 2027, "pl");
    expect(fieldTotals.in.slice(0, 4)).toEqual([212, 12, null, 200]);
    expect(fieldTotals.out.slice(0, 4)).toEqual([75, 75, null, null]);
    expect(totals[0].slice(0, 4)).toEqual([137, -63, null, 200]);
    expect(totals[1].slice(0, 4)).toEqual([137, -63, null, 137]);
    expect(itemYear(budget, sheet, "food", "out", 2027, "pl")).toBe(25);
    expect(itemYear(budget, sheet, "car", "out", 2028, "pl")).toBeNull();
  });
});
