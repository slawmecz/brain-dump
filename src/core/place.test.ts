import { describe, expect, it } from "vitest";
import type { Layout } from "./layout";
import { cellPlace, dayText, layoutChanges, momentText, monthText, sameLayout } from "./place";
import { Sheet } from "./sheet";

const layout: Layout = {
  v: 1,
  lang: "pl",
  fontSize: 20,
  pages: [
    {
      id: "log",
      kind: "days",
      title: "Dziennik",
      fields: [
        { id: "hours", label: "Godz.", type: "number" },
        { id: "note", label: "Notatka" },
      ],
    },
    { id: "spend", kind: "months", title: "Wydatki", fields: [{ id: "sum", label: "Kwota" }] },
    { id: "sport", kind: "items", title: "Sport" },
    {
      id: "bills",
      kind: "ledger",
      title: "Rachunki",
      fields: [{ id: "paid", label: "Zapłacono" }],
    },
    {
      id: "notes",
      kind: "list",
      title: "Notatki",
      fields: [
        { id: "topic", label: "Temat" },
        { id: "text", label: "" },
      ],
    },
    {
      id: "shop",
      kind: "list",
      title: "Zakupy",
      monthly: true,
      fields: [
        { id: "day", label: "Data", type: "date" },
        { id: "price", label: "Cena", type: "number" },
        { id: "what", label: "Produkt" },
      ],
      monthFields: [{ id: "budget", label: "Budżet", type: "number" }],
    },
  ],
};

const changed = (edit: (copy: Layout) => void) => {
  const copy = structuredClone(layout);
  edit(copy);
  return copy;
};

describe("dates in words", () => {
  it("names a day and a month in both languages", () => {
    expect(dayText("2027-01-12", "pl")).toBe("12 stycznia 2027");
    expect(dayText("2027-09-01", "pl")).toBe("1 września 2027");
    expect(dayText("2027-01-12", "en")).toBe("12 January 2027");
    expect(monthText("2027-02", "pl")).toBe("luty 2027");
    expect(monthText("2027-02", "en")).toBe("February 2027");
    expect(momentText(new Date(2027, 0, 12, 14, 5).getTime(), "pl")).toBe(
      "12 stycznia 2027, 14:05",
    );
    expect(momentText(new Date(2027, 11, 31, 9, 0).getTime(), "en")).toBe("31 December 2027, 9:00");
  });
});

describe("cellPlace", () => {
  const sheet = new Sheet();
  sheet.set("sport", "run", "name", "Bieganie");
  sheet.set("bills", "power", "name", "Prąd");
  sheet.set("notes", "a1", "topic", "Pomysł na ogród przy domu z warzywami i ziołami");
  sheet.set("notes", "a1", "text", "posadzić wiosną");
  sheet.set("shop", "2027-03/b2", "what", "Chleb");
  const place = (page: string, row: string, col: string, lang: "pl" | "en" = "pl") =>
    cellPlace(layout, sheet, { page, row, col }, lang);

  it("names days and months by their date and the column label", () => {
    expect(place("log", "2027-01-12", "hours")).toBe("Dziennik · 12 stycznia 2027 · Godz.");
    expect(place("log", "2027-01-12", "hours", "en")).toBe("Dziennik · 12 January 2027 · Godz.");
    expect(place("spend", "2027-02", "sum")).toBe("Wydatki · luty 2027 · Kwota");
  });

  it("names items by their name, then the day or the item's own column", () => {
    expect(place("sport", "run", "2027-03-05")).toBe("Sport · Bieganie · 5 marca 2027");
    expect(place("sport", "run", "group")).toBe("Sport · Bieganie · grupa");
    expect(place("sport", "swim", "name")).toBe("Sport · swim · nazwa");
    expect(place("bills", "power", "2027-01:paid")).toBe(
      "Rachunki · Prąd · styczeń 2027, Zapłacono",
    );
    expect(place("bills", "power", "hidden", "en")).toBe("Rachunki · Prąd · hidden");
    expect(place("sport", "swim", "constructor")).toBe("Sport · swim · constructor");
  });

  it("names a list row by its other text, cut when long", () => {
    expect(place("notes", "a1", "text")).toBe("Notatki · Pomysł na ogród przy domu z… · text");
    expect(place("notes", "a1", "topic")).toBe("Notatki · posadzić wiosną · Temat");
    expect(place("notes", "zz", "topic")).toBe("Notatki · wiersz · Temat");
    sheet.set("notes", "b1", "text", "Lista\ndruga linia");
    expect(place("notes", "b1", "topic")).toBe("Notatki · Lista · Temat");
    expect(place("shop", "2027-03/b2", "price")).toBe("Zakupy · marzec 2027 · Chleb · Cena");
    sheet.set("shop", "2027-03/b2", "day", "2027-03-04");
    expect(place("shop", "2027-03/b2", "price")).toBe("Zakupy · marzec 2027 · Chleb · Cena");
    expect(place("shop", "2027-03/b2", "what")).toBe(
      "Zakupy · marzec 2027 · 4 marca 2027 · Produkt",
    );
    expect(place("shop", "2027-03", "budget")).toBe("Zakupy · marzec 2027 · Budżet");
  });

  it("falls back to ids for a tab or column the layout no longer has", () => {
    expect(place("gone", "2027-01-12", "x")).toBe("gone · 2027-01-12 · x");
    expect(place("log", "2027-01-12", "old")).toBe("Dziennik · 12 stycznia 2027 · old");
    expect(cellPlace(null, sheet, { page: "log", row: "r", col: "c" }, "pl")).toBe("log · r · c");
  });
});

describe("layoutChanges", () => {
  it("says nothing for the first layout and says so when nothing changed", () => {
    expect(layoutChanges(null, layout, "pl")).toEqual([]);
    expect(layoutChanges(layout, structuredClone(layout), "pl")).toEqual([
      "Zapisano układ bez zmian",
    ]);
  });

  it("describes new, renamed and hidden columns", () => {
    const after = changed((l) => {
      const log = l.pages[0] as Extract<Layout["pages"][number], { kind: "days" }>;
      log.fields = [
        { id: "hours", label: "Godziny", type: "number" },
        { id: "mood", label: "Nastrój" },
      ];
    });
    expect(layoutChanges(layout, after, "pl")).toEqual([
      "Zmieniono nazwę kolumny »Godz.« na »Godziny« w zakładce »Dziennik«",
      "Dodano kolumnę »Nastrój« w zakładce »Dziennik«",
      "Ukryto kolumnę »Notatka« w zakładce »Dziennik«",
    ]);
    expect(layoutChanges(after, layout, "en")).toEqual([
      "Renamed the column »Godziny« to »Godz.« in »Dziennik«",
      "Added the column »Notatka« to »Dziennik«",
      "Hid the column »Nastrój« in »Dziennik«",
    ]);
  });

  it("tells a change of a column's settings apart from its name", () => {
    const after = changed((l) => {
      const notes = l.pages[4] as Extract<Layout["pages"][number], { kind: "list" }>;
      notes.fields[0] = { id: "topic", label: "Sprawa", width: 30 };
    });
    expect(layoutChanges(layout, after, "pl")).toEqual([
      "Zmieniono nazwę kolumny »Temat« na »Sprawa« w zakładce »Notatki«",
      "Zmieniono ustawienia zakładki »Notatki«",
    ]);
  });

  it("describes tabs that were added, hidden, renamed and moved", () => {
    const after = changed((l) => {
      l.pages[0].title = "Praca";
      l.pages.splice(2, 1);
      l.pages.push({
        id: "books",
        kind: "list",
        title: "Książki",
        fields: [{ id: "t", label: "T" }],
      });
      l.pages.reverse();
    });
    expect(layoutChanges(layout, after, "pl")).toEqual([
      "Zmieniono nazwę zakładki »Dziennik« na »Praca«",
      "Ukryto zakładkę »Sport«",
      "Dodano zakładkę »Książki«",
      "Zmieniono kolejność zakładek",
    ]);
  });

  it("treats a tab of another kind under the same id as hidden and added", () => {
    const after = changed((l) => {
      l.pages[1] = { id: "spend", kind: "days", title: "Wydatki", fields: [] };
    });
    expect(layoutChanges(layout, after, "pl")).toEqual([
      "Ukryto zakładkę »Wydatki«",
      "Dodano zakładkę »Wydatki«",
    ]);
  });

  it("describes the text size and the language", () => {
    const after = changed((l) => {
      l.fontSize = 24;
      l.lang = "en";
    });
    expect(layoutChanges(layout, after, "pl")).toEqual([
      "Zmieniono wielkość liter z 20 na 24",
      "Zmieniono język",
    ]);
  });

  it("tells layouts apart by their content, not by the order of their keys", () => {
    const backwards = (o: object) => Object.fromEntries(Object.entries(o).reverse());
    const reordered = { ...backwards(layout), pages: layout.pages.map(backwards) } as Layout;
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(layout));
    expect(sameLayout(layout, reordered)).toBe(true);
    expect(
      sameLayout(
        layout,
        changed((l) => (l.fontSize = 22)),
      ),
    ).toBe(false);
  });

  it("does not see a rename when a list uses a column id again for its months", () => {
    const twice = changed((l) => {
      const shop = l.pages[5] as Extract<Layout["pages"][number], { kind: "list" }>;
      shop.monthFields = [{ id: "price", label: "Suma cen" }];
    });
    expect(layoutChanges(twice, structuredClone(twice), "pl")).toEqual([
      "Zapisano układ bez zmian",
    ]);
  });
});
