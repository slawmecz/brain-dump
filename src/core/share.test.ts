import { describe, expect, it } from "vitest";
import type { Layout, PageOf, Section } from "./layout";
import { sharedView } from "./share";

const journal: Section = {
  id: "journal",
  title: "Journal",
  kind: "journal",
  fields: [
    { id: "hours", label: "Hours", type: "number", unit: "h", total: "sum" },
    { id: "text", label: "Note", type: "text" },
  ],
};
const found: Section = { id: "found", title: "Findings", kind: "notes", hint: "What and why" };
const hidden: Section = { id: "private", title: "Private", kind: "notes", hidden: true };

const thesis: PageOf<"project"> = {
  id: "thesis",
  kind: "project",
  title: "Thesis",
  note: "Splats on a phone",
  sections: [journal, found, hidden],
};

const layout: Layout = {
  v: 1,
  lang: "en",
  numbers: "pl",
  fontSize: 20,
  pages: [
    { id: "desk", kind: "desk", title: "Desk" },
    thesis,
    { id: "old", kind: "project", title: "Old", hidden: true, sections: [found] },
  ],
  templates: [{ id: "mine", title: "Mine", sections: [{ title: "Ideas", kind: "notes" }] }],
};

const cell = (row: string, col: string, value: string) => ({ row, col, value });

describe("what a share link shows", () => {
  it("names each key it sends, and keeps only the cells of the sections shown", () => {
    const view = sharedView(layout, "thesis", [
      cell("2026-12-29", "hours", "3"),
      cell("2026-12-29", "text", "Loader fixed"),
      // A column the journal no longer has, and a day row that is not a date.
      cell("2026-12-29", "weight", "81"),
      cell("2026-12", "hours", "9"),
      cell("found/k1a2b3c4d", "title", "Opacity reset hurts thin parts"),
      cell("found/k1a2b3c4d", "text", "Seen on three scenes."),
      cell("found/k1a2b3c4d", "note", "not a column of entries"),
      cell("private/k1a2b3c4d", "text", "a hidden section"),
      cell("journal/k1a2b3c4d", "title", "a journal holds no entries"),
      cell("other/k1a2b3c4d", "title", "a section that is not there"),
      cell("foundx", "title", "no slash"),
      cell("/k1a2b3c4d", "title", "no section"),
      cell("found/k1a2b3c4e", "title", ""),
    ]);
    // As it goes out: JSON leaves out a unit or total that is not there.
    expect(JSON.parse(JSON.stringify(view))).toEqual({
      lang: "en",
      numbers: "pl",
      title: "Thesis",
      note: "Splats on a phone",
      sections: [
        {
          id: "journal",
          title: "Journal",
          kind: "journal",
          fields: [
            { id: "hours", label: "Hours", type: "number", unit: "h", total: "sum" },
            { id: "text", label: "Note", type: "text" },
          ],
        },
        { id: "found", title: "Findings", kind: "notes" },
      ],
      cells: [
        cell("2026-12-29", "hours", "3"),
        cell("2026-12-29", "text", "Loader fixed"),
        cell("found/k1a2b3c4d", "title", "Opacity reset hurts thin parts"),
        cell("found/k1a2b3c4d", "text", "Seen on three scenes."),
      ],
    });
  });

  it("leaves out the journal's days while the journal is hidden", () => {
    const sections = [{ ...journal, hidden: true as const }, found];
    const view = sharedView({ ...layout, pages: [{ ...thesis, sections }] }, "thesis", [
      cell("2026-12-29", "hours", "3"),
      cell("found/k1a2b3c4d", "title", "Kept"),
    ]);
    expect(view?.sections.map((s) => s.id)).toEqual(["found"]);
    expect(view?.cells).toEqual([cell("found/k1a2b3c4d", "title", "Kept")]);
  });

  it("shares the text of each quote, and nothing else of it", () => {
    const quotes: Section = { id: "quotes", title: "Quotes", kind: "quotes" };
    const view = sharedView({ ...layout, pages: [{ ...thesis, sections: [quotes] }] }, "thesis", [
      cell("quotes/k1a2b3c4d", "text", "Carpe diem."),
      cell("quotes/k1a2b3c4d", "title", "a quote has no title"),
      cell("2026-12-29", "hours", "3"),
    ]);
    expect(view?.sections).toEqual([quotes]);
    expect(view?.cells).toEqual([cell("quotes/k1a2b3c4d", "text", "Carpe diem.")]);
  });

  it("shows nothing but a project that is shown", () => {
    for (const page of ["desk", "old", "nothing", ""]) {
      expect(sharedView(layout, page, [cell("2026-12-29", "task", "x")])).toBeNull();
    }
  });
});
