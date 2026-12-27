import { describe, expect, it } from "vitest";
import type { PageOf } from "./layout";
import { groupRows, listRows, listSummaries, monthFieldValues, monthRowId } from "./list";
import { newRowId, Sheet } from "./sheet";

const day = (d: number) => Date.UTC(2027, 0, d);

describe("lists", () => {
  const products: PageOf<"list"> = {
    id: "food",
    kind: "list",
    title: "Spożywcze",
    groupBy: "cat",
    fields: [
      { id: "cat", label: "Kategoria" },
      { id: "name", label: "Produkt" },
      { id: "ok", label: "Ocena" },
    ],
  };

  it("keeps rows in the order they were added and groups them by category", () => {
    const sheet = new Sheet();
    const add = (t: number, cat: string, name: string) => {
      const id = newRowId(t);
      if (cat) sheet.set("food", id, "cat", cat);
      sheet.set("food", id, "name", name);
    };
    add(day(3), "Przyprawy", "Cynamon");
    add(day(1), "Kawa", "Jacobs");
    add(day(2), "", "Coś bez kategorii");
    add(day(4), "kawa", "MK Cafe");

    const rows = listRows(products, sheet, "pl");
    expect(rows.map((r) => r.values[1])).toEqual([
      "Jacobs",
      "Coś bez kategorii",
      "Cynamon",
      "MK Cafe",
    ]);
    expect(groupRows(products, rows).map((g) => [g.name, g.rows.length])).toEqual([
      ["Kawa", 2],
      ["Przyprawy", 1],
      ["", 1],
    ]);

    const mk = rows[3].id;
    sheet.set("food", mk, "cat", "Herbata");
    const changed = listRows(products, sheet, "pl");
    expect(groupRows(products, changed).map((g) => g.name)).toEqual([
      "Herbata",
      "Kawa",
      "Przyprawy",
      "",
    ]);
    const whileTyping = groupRows(products, changed, new Map([[mk, "kawa"]]));
    expect(whileTyping.map((g) => [g.name, g.rows.length])).toEqual([
      ["Kawa", 2],
      ["Przyprawy", 1],
      ["", 1],
    ]);
  });

  it("numbers the rows under each date and counts days between dates", () => {
    const trips: PageOf<"list"> = {
      id: "trips",
      kind: "list",
      title: "Wycieczki",
      fields: [
        { id: "date", label: "Data", type: "date", bottom: [{ fn: "count", label: "Wyjazdy:" }] },
        { id: "after", label: "Po dniach", formula: "gap", bottom: [{ fn: "avg", label: "śr." }] },
        { id: "nr", label: "Nr", formula: "nr" },
        { id: "name", label: "Uczestnik", bottom: [{ fn: "count" }] },
      ],
    };
    const sheet = new Sheet();
    const rows: [string, string][] = [
      ["4 I 2027", "A"],
      ["", "B"],
      ["", "C"],
      ["14 II", "D"],
      ["", "E"],
    ];
    rows.forEach(([date, name], i) => {
      const id = newRowId(day(1) + i);
      if (date) sheet.set("trips", id, "date", date);
      sheet.set("trips", id, "name", name);
    });

    expect(listRows(trips, sheet, "pl").map((r) => r.values)).toEqual([
      ["4 I 2027", "", "1", "A"],
      ["", "", "2", "B"],
      ["", "", "3", "C"],
      ["14 II", "41", "1", "D"],
      ["", "", "2", "E"],
    ]);
    const all = listRows(trips, sheet, "pl");
    expect(listSummaries(trips, all, "pl")).toEqual([["Wyjazdy: 2", "śr. 41", "", "5"]]);
  });

  it("sums the company and private columns separately and works out income", () => {
    const expenses: PageOf<"list"> = {
      id: "money",
      kind: "list",
      title: "Finanse",
      monthly: true,
      fields: [
        { id: "what", label: "Pozycja" },
        { id: "firm", label: "Firma", type: "number", bottom: [{ fn: "sum" }] },
        { id: "own", label: "Prywatne", type: "number", bottom: [{ fn: "sum" }] },
      ],
      monthFields: [
        { id: "p", label: "Przychody (P)", type: "number" },
        { id: "k", label: "Koszty (K)", type: "number" },
        { id: "d", label: "Dochód (D)", formula: "p - k" },
      ],
    };
    const sheet = new Sheet();
    const add = (i: number, cells: Record<string, string>) => {
      const id = monthRowId("2027-01", newRowId(day(1) + i));
      for (const [col, value] of Object.entries(cells)) sheet.set("money", id, col, value);
    };
    add(1, { what: "Leasing", firm: "300,50+200,25" });
    add(2, { what: "Gaz", own: "80,10" });
    add(3, { what: "Paliwo", firm: "99,25" });
    sheet.set("money", monthRowId("2027-02", newRowId(day(40))), "firm", "999");
    sheet.set("money", "2027-01", "p", "5.000");
    sheet.set("money", "2027-01", "k", "1.200");

    const rows = listRows(expenses, sheet, "pl", "2027-01");
    expect(rows).toHaveLength(3);
    expect(listSummaries(expenses, rows, "pl")).toEqual([["", "600", "80,1"]]);
    expect(monthFieldValues(expenses, sheet, "2027-01", "pl")).toEqual([
      "5.000",
      "1.200",
      "3\u00a0800",
    ]);
    expect(listRows(expenses, sheet, "pl")).toHaveLength(0);
  });
});
