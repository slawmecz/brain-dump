import { describe, expect, it } from "vitest";
import { itemsOf } from "./items";
import { checkLayout, type Layout, type PageOf } from "./layout";
import { Sheet } from "./sheet";
import { paperLayout } from "./starters";
import {
  addColumn,
  addTable,
  hasColumns,
  hiddenRows,
  hideColumn,
  hideTab,
  moveColumn,
  moveRow,
  moveTab,
  renameColumn,
  renameTab,
} from "./tables";

const paper = () => paperLayout("pl");

/** The layout, after checking that the app can show it. */
function valid(layout: Layout | string | null): Layout {
  expect(layout).not.toBeNull();
  expect(typeof layout).toBe("object");
  const checked = checkLayout(layout);
  expect(checked.ok ? [] : checked.errors).toEqual([]);
  return layout as Layout;
}

const page = (layout: Layout, id: string) => layout.pages.find((p) => p.id === id)!;
const labels = (layout: Layout, id: string) => {
  const table = page(layout, id);
  return hasColumns(table) ? table.fields.map((f) => f.label) : [];
};
const titles = (layout: Layout) => layout.pages.map((p) => p.title);

describe("a table made by hand", () => {
  it("comes in four shapes, at the end, with the columns that have a name", () => {
    const before = paper();
    const columns = [
      { label: " Podlewanie ", type: "mark" as const },
      { label: "Zbiory (kg)", type: "number" as const, sum: true },
      { label: "   ", type: "text" as const },
      { label: "Uwagi", type: "text" as const },
      { label: "Ile", type: "number" as const },
    ];
    for (const shape of ["list", "days", "months"] as const) {
      const layout = valid(addTable(before, "Ogród", shape, columns));
      expect(titles(layout)).toEqual([...titles(before), "Ogród"]);
      const table = layout.pages.at(-1)!;
      expect(table.kind).toBe(shape);
      expect(table.id).toMatch(/^ogrod_[a-z0-9]{4}$/);
      expect(hasColumns(table) && table.fields.map(({ id: _, ...f }) => f)).toEqual([
        { label: "Podlewanie", type: "mark" },
        { label: "Zbiory (kg)", type: "number", bottom: [{ fn: "sum" }] },
        { label: "Uwagi" },
        { label: "Ile", type: "number" },
      ]);
      expect(hasColumns(table) && table.fields.map((f) => f.id)).toEqual([
        expect.stringMatching(/^podlewanie_[a-z0-9]{4}$/),
        expect.stringMatching(/^zbiory_kg_[a-z0-9]{4}$/),
        expect.stringMatching(/^uwagi_[a-z0-9]{4}$/),
        expect.stringMatching(/^ile_[a-z0-9]{4}$/),
      ]);
    }
    // A whole year: things in rows, a mark a day; its columns are the days.
    const year = valid(addTable(before, "Ogród", "items", columns));
    expect(year.pages.at(-1)).toEqual({
      id: expect.stringMatching(/^ogrod_[a-z0-9]{4}$/),
      title: "Ogród",
      kind: "items",
    });
    // The layout it was made from is as it was.
    expect(before).toEqual(paper());
  });

  it("needs a name, and a column unless it is a whole year", () => {
    const columns = [{ label: "Uwagi", type: "text" as const }];
    expect(addTable(paper(), "  ", "list", columns)).toBeNull();
    expect(addTable(paper(), "Ogród", "days", [{ label: " ", type: "text" }])).toBeNull();
    expect(addTable(paper(), "Ogród", "months", [])).toBeNull();
    expect(addTable(paper(), "x".repeat(41), "list", columns)).toBeNull();
  });

  it("is refused when the notebook has all the tabs it can", () => {
    let layout = paper();
    while (layout.pages.length < 60) {
      layout = valid(addTable(layout, `Tabela ${layout.pages.length}`, "items", []));
    }
    expect(addTable(layout, "Jeszcze jedna", "items", [])).toBeNull();
  });
});

describe("columns by hand", () => {
  it("are added at the end of a table of columns, and nowhere else", () => {
    const layout = valid(addColumn(paper(), "sleep", { label: "Sny", type: "text" }));
    expect(labels(layout, "sleep")).toEqual(["Pobudka", "Do łóżka", "Zaśnięcie", "Drzemka", "Sny"]);
    expect(layout.pages.filter((p) => p.id !== "sleep")).toEqual(
      paper().pages.filter((p) => p.id !== "sleep"),
    );
    expect(addColumn(paper(), "sleep", { label: "", type: "text" })).toBeNull();
    // A whole year and a budget have no columns to add by hand.
    expect(addColumn(paper(), "sport", { label: "Sny", type: "text" })).toBeNull();
    expect(addColumn(paper(), "budget", { label: "Sny", type: "text" })).toBeNull();
    expect(addColumn(paper(), "nothing", { label: "Sny", type: "text" })).toBeNull();
  });

  it("stop at thirty in a table", () => {
    let layout = paper();
    while (labels(layout, "sleep").length < 30) {
      layout = valid(addColumn(layout, "sleep", { label: "Kolumna", type: "number" }));
    }
    expect(addColumn(layout, "sleep", { label: "Kolumna", type: "number" })).toBeNull();
  });

  it("are renamed and moved, and nothing else changes", () => {
    const renamed = valid(renameColumn(paper(), "work", "hours", " Godziny pracy "));
    expect(labels(renamed, "work")).toEqual(["Start", "Godziny pracy", "Narastająco"]);
    // The id stays: the notes typed in the column stay with it, and the formula still works.
    expect(page(renamed, "work")).toEqual({
      ...page(paper(), "work"),
      fields: (page(paper(), "work") as PageOf<"days">).fields.map((f) =>
        f.id === "hours" ? { ...f, label: "Godziny pracy" } : f,
      ),
    });
    const same = paper();
    expect(renameColumn(same, "work", "hours", "   ")).toBe(same);
    expect(renameColumn(same, "work", "nothing", "Coś")).toBe(same);
    expect(renameColumn(paper(), "work", "hours", "x".repeat(61))).toBeNull();

    const moved = valid(moveColumn(paper(), "work", "start", 1));
    expect(labels(moved, "work")).toEqual(["Godziny", "Start", "Narastająco"]);
    const back = valid(moveColumn(moved, "work", "start", -1));
    expect(back).toEqual(paper());
    expect(moveColumn(same, "work", "start", -1)).toBe(same);
    expect(moveColumn(same, "work", "sofar", 1)).toBe(same);
  });

  it("are hidden with their notes kept, unless the table needs them", () => {
    const hidden = valid(hideColumn(paper(), "work", "start"));
    expect(labels(hidden, "work")).toEqual(["Godziny", "Narastająco"]);
    // A formula uses it: "Narastająco" adds up "Godziny"; the car's l/100 km uses km.
    expect(hideColumn(paper(), "work", "hours")).toBe("used");
    expect(hideColumn(paper(), "car", "km")).toBe("used");
    // The recipes are grouped by their category.
    expect(hideColumn(paper(), "recipes", "cat")).toBe("used");
    // A computed column can go.
    expect(labels(valid(hideColumn(paper(), "work", "sofar")), "work")).toEqual([
      "Start",
      "Godziny",
    ]);
    // The last column of a table stays.
    let layout = valid(hideColumn(paper(), "weight", "one"));
    expect(labels(layout, "weight")).toEqual(["Osoba 2"]);
    expect(hideColumn(layout, "weight", "two")).toBe("last");
    layout = paper();
    expect(hideColumn(layout, "weight", "nothing")).toBe(layout);
  });
});

describe("tabs by hand", () => {
  it("are renamed, moved either way and hidden, the last one kept", () => {
    const before = paper();
    const renamed = valid(renameTab(before, "sleep", " Sen i drzemki "));
    expect(titles(renamed)).toEqual(titles(before).map((t) => (t === "Sen" ? "Sen i drzemki" : t)));
    expect(renameTab(before, "sleep", "  ")).toBe(before);
    expect(renameTab(before, "sleep", "x".repeat(41))).toBeNull();

    // The first tab moves too: a paper notebook has no desk.
    const moved = valid(moveTab(before, "work", 1));
    expect(titles(moved).slice(0, 2)).toEqual(["Sen", "Praca"]);
    expect(valid(moveTab(moved, "work", -1))).toEqual(before);
    expect(moveTab(before, "work", -1)).toBe(before);
    expect(moveTab(before, before.pages.at(-1)!.id, 1)).toBe(before);

    const hidden = valid(hideTab(before, "sleep"));
    expect(titles(hidden)).toEqual(titles(before).filter((t) => t !== "Sen"));
    let one = before;
    for (const p of before.pages.slice(1)) one = valid(hideTab(one, p.id));
    expect(titles(one)).toEqual(["Praca"]);
    expect(hideTab(one, "work")).toBeNull();
  });
});

describe("rows of a whole year by hand", () => {
  const events = () => page(paper(), "events") as PageOf<"items">;

  /** Rows as the table shows them: by group, then by place. */
  function sheetWith(rows: [string, string, string, string?][]) {
    const sheet = new Sheet();
    for (const [id, name, group, order] of rows) {
      sheet.set("events", id, "name", name);
      sheet.set("events", id, "group", group);
      if (order) sheet.set("events", id, "order", order);
    }
    return sheet;
  }
  const apply = (sheet: Sheet, cells: [string, string, string, string][]) => {
    for (const [p, row, col, value] of cells) sheet.set(p, row, col, value);
  };
  const names = (sheet: Sheet) => itemsOf(events(), sheet).map((item) => item.name);

  it("move up and down within their group, every row of it given its place", () => {
    const sheet = sheetWith([
      ["a", "Kino", "culture"],
      ["b", "Teatr", "culture"],
      ["c", "Koncert", "culture", "1"],
      ["d", "Lekarz", "health"],
    ]);
    expect(names(sheet)).toEqual(["Koncert", "Kino", "Teatr", "Lekarz"]);
    const cells = moveRow(events(), sheet, "b", -1);
    expect(cells).toEqual([
      ["events", "b", "order", "2"],
      ["events", "a", "order", "3"],
    ]);
    apply(sheet, cells);
    expect(names(sheet)).toEqual(["Koncert", "Teatr", "Kino", "Lekarz"]);
    // The first row of a group goes no higher, the last no lower, even next to another group.
    expect(moveRow(events(), sheet, "c", -1)).toEqual([]);
    expect(moveRow(events(), sheet, "a", 1)).toEqual([]);
    expect(moveRow(events(), sheet, "d", -1)).toEqual([]);
    expect(moveRow(events(), sheet, "nothing", 1)).toEqual([]);
    apply(sheet, moveRow(events(), sheet, "c", 1));
    expect(names(sheet)).toEqual(["Teatr", "Koncert", "Kino", "Lekarz"]);
  });

  it("hidden, are listed with their names, and a hidden row keeps its marks", () => {
    const sheet = sheetWith([
      ["a", "Kino", "culture"],
      ["b", "Teatr", "culture"],
    ]);
    sheet.set("events", "a", "2026-12-29", "×");
    sheet.set("events", "a", "hidden", "1");
    expect(names(sheet)).toEqual(["Teatr"]);
    expect(hiddenRows(events(), sheet)).toEqual([{ id: "a", name: "Kino" }]);
    expect(sheet.get("events", "a", "2026-12-29")).toBe("×");
    sheet.set("events", "a", "hidden", "");
    expect(hiddenRows(events(), sheet)).toEqual([]);
    expect(names(sheet)).toEqual(["Kino", "Teatr"]);
  });
});
