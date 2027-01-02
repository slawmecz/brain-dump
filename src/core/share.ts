import type { Lang } from "./dates.ts";
import { numbersOf, type JournalField, type Layout, type Section } from "./layout.ts";

/** What a share link shows: one project as it is now, and nothing else of the account. */
export interface SharedProject {
  lang: Lang;
  /** How the notes read numbers (see numbersOf). */
  numbers: Lang;
  title: string;
  note?: string;
  sections: SharedSection[];
  cells: SharedCell[];
}

export interface SharedSection {
  id: string;
  title: string;
  kind: Section["kind"];
  fields?: JournalField[];
}

export interface SharedCell {
  row: string;
  col: string;
  value: string;
}

const DAY_ROW = /^\d{4}-\d{2}-\d{2}$/;

// Each key is named, so a key the layout gains later is not shared until it is added here.
const sharedSection = ({ id, title, kind, fields }: Section): SharedSection => ({
  id,
  title,
  kind,
  ...(fields && {
    fields: fields.map(({ id, label, type, unit, total }) => ({ id, label, type, unit, total })),
  }),
});

/**
 * What a link to `page` shows, or null when `page` is not a shown project. Of the cells given
 * it keeps only those of the sections shown now: the journal's days in its own columns, the
 * title and text of each entry, and the text of each quote.
 */
export function sharedView(
  layout: Layout,
  page: string,
  cells: SharedCell[],
): SharedProject | null {
  const project = layout.pages.find((p) => p.id === page);
  if (project?.kind !== "project" || project.hidden) return null;
  const shown = project.sections.filter((section) => !section.hidden);
  const journal = shown.find((section) => section.kind === "journal");
  const columns = new Set(journal?.fields?.map((field) => field.id));
  const notes = new Set(shown.filter((s) => s.kind === "notes").map((s) => s.id));
  const quotes = new Set(shown.filter((s) => s.kind === "quotes").map((s) => s.id));
  const kept = cells.filter(({ row, col, value }) => {
    if (value === "") return false;
    if (DAY_ROW.test(row)) return columns.has(col);
    const slash = row.indexOf("/");
    if (slash <= 0) return false;
    const section = row.slice(0, slash);
    if (quotes.has(section)) return col === "text";
    return notes.has(section) && (col === "title" || col === "text");
  });
  return {
    lang: layout.lang,
    numbers: numbersOf(layout),
    title: project.title,
    ...(project.note && { note: project.note }),
    sections: shown.map(sharedSection),
    cells: kept.map(({ row, col, value }) => ({ row, col, value })),
  };
}
