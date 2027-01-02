import { describe, expect, it } from "vitest";
import { itemsOf } from "./items";
import { appFor, checkLayout, type Layout, type PageOf } from "./layout";
import { listRows, monthFieldValues } from "./list";
import { Sheet } from "./sheet";
import {
  builtInTemplates,
  checkStarter,
  newId,
  paperLayout,
  paperRows,
  projectFrom,
  projectsLayout,
  slug,
  starterCells,
  startingTemplates,
} from "./starters";

const page = <K extends Layout["pages"][number]["kind"]>(layout: Layout, id: string, kind: K) => {
  const found = layout.pages.find((p) => p.id === id);
  if (found?.kind !== kind) throw new Error(`no ${kind} tab "${id}"`);
  return found as PageOf<K>;
};

/** The layout with every word taken out: what is left must not depend on the language. */
const shape = (layout: Layout) =>
  JSON.stringify({ ...layout, lang: "" }, (key, value: unknown) =>
    key === "title" || key === "label" || key === "hint" ? "" : value,
  );

describe("the paper calendar", () => {
  it("has twelve tables of all five kinds, the same in both languages", () => {
    for (const lang of ["pl", "en"] as const) {
      const layout = paperLayout(lang);
      expect(checkLayout(layout)).toEqual({ ok: true, layout });
      expect(layout.pages).toHaveLength(12);
      expect(new Set(layout.pages.map((p) => p.kind))).toEqual(
        new Set(["days", "months", "items", "ledger", "list"]),
      );
    }
    expect(shape(paperLayout("pl"))).toBe(shape(paperLayout("en")));
    expect(paperLayout("pl").pages.map((p) => p.title)).toEqual([
      "Praca",
      "Sen",
      "Wydarzenia",
      "Sport",
      "Hobby",
      "Waga",
      "Budżet",
      "Rachunki",
      "Przepisy",
      "Produkty",
      "Auto",
      "Notatki",
    ]);
  });

  it("starts its yearly and money tables with a few rows, in their groups", () => {
    for (const lang of ["pl", "en"] as const) {
      expect(checkStarter(paperLayout(lang), paperRows(lang))).toEqual([]);
    }
    const sheet = new Sheet();
    for (const [p, row, col, value] of starterCells(paperRows("en"))) sheet.set(p, row, col, value);
    const events = page(paperLayout("en"), "events", "items");
    expect(itemsOf(events, sheet).map((item) => [item.name, item.group])).toEqual([
      ["Cinema", "culture"],
      ["Theatre", "culture"],
      ["Get-together", "people"],
      ["Doctor", "health"],
      ["Trip", "trips"],
    ]);
    const sport = page(paperLayout("en"), "sport", "items");
    expect(itemsOf(sport, sheet).map((item) => item.show)).toEqual(["sum", "sum", "auto", "auto"]);
  });

  it("works out its computed columns", () => {
    const layout = paperLayout("pl");
    const sheet = new Sheet();
    sheet.set("car", "a1", "litres", "40");
    sheet.set("car", "a1", "km", "500");
    sheet.set("car", "a2", "litres", "35,5");
    const car = page(layout, "car", "list");
    const per100 = car.fields.findIndex((f) => f.id === "per100");
    expect(listRows(car, sheet, "pl").map((row) => row.values[per100])).toEqual(["8", ""]);

    sheet.set("bills", "2027-03/b1", "item", "Prąd");
    sheet.set("bills", "2027-03/b2", "item", "Woda");
    sheet.set("bills", "2027-03", "income", "5000");
    sheet.set("bills", "2027-03", "spent", "3200,50");
    const bills = page(layout, "bills", "list");
    expect(listRows(bills, sheet, "pl", "2027-03").map((row) => row.values[0])).toEqual(["1", "2"]);
    // Polish groups thousands with a space that keeps them on one line.
    expect(monthFieldValues(bills, sheet, "2027-03", "pl")).toEqual([
      "5000",
      "3200,50",
      "1\u00a0799,5",
    ]);
  });
});

describe("project templates", () => {
  it("make a desk and a project that pass the checks, in both languages", () => {
    for (const lang of ["pl", "en"] as const) {
      for (const template of builtInTemplates(lang)) {
        const layout = projectsLayout(template, lang);
        expect(checkLayout(layout)).toEqual({ ok: true, layout });
        const [desk, project] = layout.pages;
        expect(desk.kind).toBe("desk");
        expect(project).toMatchObject({ kind: "project", title: template.title });
        expect(project.id).toMatch(new RegExp(`^${slug(template.title, "project")}_[a-z0-9]{4}$`));
      }
    }
    expect(builtInTemplates("pl").map((t) => t.title)).toEqual([
      "Badania",
      "Sport",
      "Projekt",
      "Cytaty",
    ]);
    expect(builtInTemplates("en").map((t) => t.title)).toEqual([
      "Research",
      "Sport",
      "Project",
      "Quotes",
    ]);
  });

  it("give quotes a single section of quotes, which only the seventh app can show", () => {
    const quotes = builtInTemplates("en").find((t) => t.id === "quotes")!;
    const project = projectFrom(quotes, "quotes_ab12");
    expect(project.sections).toEqual([{ id: "quotes", title: "Quotes", kind: "quotes" }]);
    expect(appFor(projectsLayout(quotes, "en"))).toBe(7);
    expect(appFor(projectsLayout(builtInTemplates("en")[0], "en"))).toBe(2);
    // A new notebook starts with a project to work on; quotes are added on the desk.
    expect(startingTemplates("en").map((t) => t.id)).toEqual(["research", "sport", "blank"]);
  });

  it("give research a journal of hours, and sport a run summed and a weight averaged", () => {
    const [research, sport] = builtInTemplates("en");
    expect(projectFrom(research, "thesis").sections.map((s) => [s.id, s.kind])).toEqual([
      ["daily_log", "journal"],
      ["findings", "notes"],
      ["literature", "notes"],
      ["understanding", "notes"],
      ["ideas", "notes"],
    ]);
    expect(research.sections[0].fields?.[0]).toMatchObject({ id: "hours", total: "sum" });
    expect(sport.sections[0].fields).toEqual([
      { id: "training", label: "Training", type: "text" },
      { id: "run", label: "Run", type: "number", unit: "km", total: "sum" },
      { id: "weight", label: "Weight", type: "number", unit: "kg", total: "avg" },
    ]);
    const polish = projectFrom(builtInTemplates("pl")[0], "badania");
    expect(polish.sections.map((s) => s.id)).toEqual([
      "dziennik",
      "wyniki",
      "literatura",
      "zrozumienie",
      "pomysly",
    ]);
  });

  it("give two sections with one title ids of their own", () => {
    const twice = { id: "t", title: "T", sections: [{ title: "Notes", kind: "notes" as const }] };
    twice.sections.push(twice.sections[0]);
    expect(projectFrom(twice, "p").sections.map((s) => s.id)).toEqual(["notes", "notes_2"]);
  });
});

describe("ids made from titles", () => {
  it("keep letters a to z, digits and _, and start with a letter", () => {
    expect(slug("Pomysły", "x")).toBe("pomysly");
    expect(slug("Łódź i Kraków", "x")).toBe("lodz_i_krakow");
    expect(slug("Zażółć gęślą jaźń", "x")).toBe("zazolc_gesla_jazn");
    expect(slug("2027: plan", "project")).toBe("project_2027_plan");
    expect(slug("!!!", "section")).toBe("section");
    expect(slug("A very long title of a section, longer than any id", "x")).toBe(
      "a_very_long_title_of",
    );
    const id = newId("Pomysły", "x");
    expect(id).toMatch(/^pomysly_[a-z0-9]{4}$/);
    expect(newId("Pomysły", "x")).not.toBe(id);
  });
});
