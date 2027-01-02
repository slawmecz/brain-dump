import { describe, expect, it } from "vitest";
import { appFor, checkLayout, type Layout, type PageOf } from "./layout";
import { newRowId, Sheet } from "./sheet";
import { builtInTemplates, projectsLayout } from "./starters";
import {
  addSection,
  hidePage,
  hideSection,
  linkClockify,
  MOST_SECTIONS,
  MOST_TEMPLATES,
  movePage,
  moveSection,
  renamePage,
  renameSection,
  saveTemplate,
  sectionCount,
} from "./structure";

const template = (id: string) => builtInTemplates("pl").find((t) => t.id === id)!;

/** The desk, then a Research project and a Sport one. */
function notebook(): Layout {
  const layout = projectsLayout(template("research"), "pl");
  const sport = projectsLayout(template("sport"), "pl").pages[1];
  return { ...layout, pages: [...layout.pages, sport] };
}

const valid = (layout: Layout | null) => {
  const checked = checkLayout(layout);
  expect(checked.ok ? [] : checked.errors).toEqual([]);
  return layout!;
};

const project = (layout: Layout, at: number) => layout.pages[at] as PageOf<"project">;

describe("changing a notebook's structure by hand", () => {
  it("renames, moves and hides a project, and keeps the desk first", () => {
    const layout = notebook();
    const [desk, research, sport] = layout.pages.map((p) => p.id);

    const renamed = valid(renamePage(layout, research, "  Doktorat "));
    expect(renamed.pages.map((p) => p.title)).toEqual(["Biurko", "Doktorat", "Sport"]);
    expect(renamePage(layout, research, "   ")).toBe(layout);

    const moved = valid(movePage(layout, sport, -1));
    expect(moved.pages.map((p) => p.id)).toEqual([desk, sport, research]);
    expect(movePage(layout, research, -1)).toBe(layout);
    expect(movePage(layout, sport, 1)).toBe(layout);
    expect(movePage(layout, desk, 1)).toBe(layout);

    const hidden = valid(hidePage(layout, research, true));
    expect(project(hidden, 1).hidden).toBe(true);
    const shown = valid(hidePage(hidden, research, false));
    expect("hidden" in project(shown, 1)).toBe(false);
    expect(shown).toEqual(layout);
    // The desk can't be hidden.
    expect(hidePage(layout, desk, true)).toEqual(layout);
  });

  it("renames, moves and hides a section, its id never changing", () => {
    const layout = notebook();
    const research = project(layout, 1);
    const ids = research.sections.map((s) => s.id);

    const renamed = valid(renameSection(layout, research.id, "wyniki", "Co wyszło"));
    expect(project(renamed, 1).sections[1]).toMatchObject({ id: "wyniki", title: "Co wyszło" });

    const moved = valid(moveSection(layout, research.id, "pomysly", -1));
    expect(project(moved, 1).sections.map((s) => s.id)).toEqual([
      "dziennik",
      "wyniki",
      "literatura",
      "pomysly",
      "zrozumienie",
    ]);
    expect(moveSection(layout, research.id, "dziennik", -1)).toEqual(layout);
    expect(moveSection(layout, research.id, "pomysly", 1)).toEqual(layout);

    const hidden = valid(hideSection(layout, research.id, "wyniki", true));
    expect(project(hidden, 1).sections[1].hidden).toBe(true);
    expect(valid(hideSection(hidden, research.id, "wyniki", false))).toEqual(layout);
    expect(project(hidden, 1).sections.map((s) => s.id)).toEqual(ids);
  });

  it("adds a section of entries, and a journal only to a project without one", () => {
    const layout = notebook();
    const research = project(layout, 1);
    const added = valid(addSection(layout, research.id, " Sprzęt ", "notes", "pl"));
    const section = project(added, 1).sections.at(-1)!;
    expect(section).toMatchObject({ title: "Sprzęt", kind: "notes" });
    expect(section.id).toMatch(/^sprzet_[a-z0-9]{4}$/);

    expect(addSection(layout, research.id, "Drugi dziennik", "journal", "pl")).toBeNull();
    expect(addSection(layout, research.id, "  ", "notes", "pl")).toBeNull();

    const without = hideSection(layout, research.id, "dziennik", true);
    // A hidden journal is still the project's journal: its days stay under it.
    expect(addSection(without, research.id, "Dziennik", "journal", "pl")).toBeNull();

    const plain = {
      ...layout,
      pages: layout.pages.map((p) =>
        p.id === research.id ? { ...research, sections: research.sections.slice(1) } : p,
      ),
    };
    const journal = valid(addSection(plain, research.id, "Dziennik", "journal", "en"));
    expect(
      project(journal, 1)
        .sections.at(-1)!
        .fields!.map((f) => [f.id, f.label]),
    ).toEqual([
      ["hours", "Hours"],
      ["text", "Note"],
    ]);

    let full: Layout = layout;
    while (project(full, 1).sections.length < MOST_SECTIONS) {
      full = valid(addSection(full, research.id, "Notatki", "notes", "pl"));
    }
    expect(addSection(full, research.id, "Jeszcze jedna", "notes", "pl")).toBeNull();
  });

  it("keeps a project's shown sections as a template, up to twelve", () => {
    const layout = notebook();
    const sport = project(layout, 2);
    const hidden = hideSection(layout, sport.id, "rekordy", true);
    const kept = valid(saveTemplate(hidden, sport.id, "pl"));
    // "Sport" is the built-in template's name, so this one gets a number.
    expect(kept.templates).toEqual([
      {
        id: expect.stringMatching(/^sport_[a-z0-9]{4}$/),
        title: "Sport 2",
        sections: [{ title: "Dziennik", kind: "journal", fields: sport.sections[0].fields }],
      },
    ]);
    const again = valid(saveTemplate(kept, sport.id, "pl"));
    expect(again.templates!.map((t) => t.title)).toEqual(["Sport 2", "Sport 3"]);
    const renamed = valid(saveTemplate(renamePage(layout, sport.id, "Bieganie"), sport.id, "pl"));
    expect(renamed.templates!.map((t) => t.title)).toEqual(["Bieganie"]);

    let full: Layout = layout;
    for (let i = 0; i < MOST_TEMPLATES; i++) full = valid(saveTemplate(full, sport.id, "pl"));
    expect(saveTemplate(full, sport.id, "pl")).toBeNull();
    const none = sport.sections.reduce((l, s) => hideSection(l, sport.id, s.id, true), layout);
    expect(saveTemplate(none, sport.id, "pl")).toBeNull();
  });

  it("links a project's hours to a Clockify project and back, for the newest app only", () => {
    const layout = notebook();
    const research = layout.pages[1].id;
    const linked = valid(linkClockify(layout, research, "64a687e29ae1f428e7ebe303"));
    expect(project(linked, 1).clockify).toBe("64a687e29ae1f428e7ebe303");
    expect(appFor(layout)).toBe(2);
    expect(appFor(linked)).toBe(4);
    expect(linkClockify(linked, research, "64a687e29ae1f428e7ebe303")).toBe(linked);
    const typed = valid(linkClockify(linked, research, ""));
    expect("clockify" in project(typed, 1)).toBe(false);
    expect(typed).toEqual(layout);
    // The desk can't take hours from Clockify, and an id is letters and digits only.
    expect(linkClockify(layout, layout.pages[0].id, "abc")).toBe(layout);
    expect(checkLayout(linkClockify(layout, research, "a/b")).ok).toBe(false);
  });

  it("counts what a section holds, so hiding can say it", () => {
    const layout = notebook();
    const research = project(layout, 1);
    const sheet = new Sheet();
    sheet.set(research.id, "2026-12-28", "hours", "3");
    sheet.set(research.id, "2026-12-29", "text", "Ablacja");
    sheet.set(research.id, "2026-12-27", "gone", "a removed column's note");
    sheet.set(research.id, `wyniki/${newRowId()}`, "title", "Loader bug");
    sheet.set(research.id, `wyniki/${newRowId()}`, "text", "Only a text");
    sheet.set(research.id, `pomysly/${newRowId()}`, "title", "Prune");
    sheet.set(research.id, `cytaty/${newRowId()}`, "text", "Festina lente");
    const [journal, found] = research.sections;
    const quotes = { id: "cytaty", title: "Cytaty", kind: "quotes" } as const;
    expect(sectionCount(sheet, research.id, journal)).toBe(2);
    expect(sectionCount(sheet, research.id, found)).toBe(2);
    expect(sectionCount(sheet, research.id, quotes)).toBe(1);
  });
});
