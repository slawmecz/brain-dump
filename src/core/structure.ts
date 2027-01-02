import type { Lang } from "./dates.ts";
import type { Layout, PageOf, Section } from "./layout.ts";
import type { Sheet } from "./sheet.ts";
import { builtInTemplates, newId } from "./starters.ts";

type Project = PageOf<"project">;

/** The most sections a project and the most templates a notebook can have. */
export const MOST_SECTIONS = 12;
export const MOST_TEMPLATES = 12;

const withProject = (layout: Layout, id: string, change: (p: Project) => Project): Layout => ({
  ...layout,
  pages: layout.pages.map((p) => (p.id === id && p.kind === "project" ? change(p) : p)),
});

const withSection = (
  layout: Layout,
  project: string,
  id: string,
  change: (s: Section) => Section,
): Layout =>
  withProject(layout, project, (p) => ({
    ...p,
    sections: p.sections.map((s) => (s.id === id ? change(s) : s)),
  }));

/** Hidden, or without the key: a part that is shown has none. */
function hide<T extends { hidden?: true }>(part: T, hidden: boolean): T {
  const { hidden: _, ...shown } = part;
  return (hidden ? { ...shown, hidden: true } : shown) as T;
}

/** The desk or a project under a new name; a name of spaces leaves it as it was. */
export function renamePage(layout: Layout, id: string, title: string): Layout {
  const name = title.trim();
  if (!name) return layout;
  return { ...layout, pages: layout.pages.map((p) => (p.id === id ? { ...p, title: name } : p)) };
}

/** A project that takes its hours from a Clockify project, or ("") types them again. */
export function linkClockify(layout: Layout, id: string, clockify: string): Layout {
  const page = layout.pages.find((p) => p.id === id);
  if (page?.kind !== "project" || (page.clockify ?? "") === clockify) return layout;
  const { clockify: _, ...rest } = page;
  const next = clockify ? { ...rest, clockify } : rest;
  return { ...layout, pages: layout.pages.map((p) => (p === page ? next : p)) };
}

/** A project's tab one place to the left (-1) or right (1). The desk stays first. */
export function movePage(layout: Layout, id: string, by: -1 | 1): Layout {
  const pages = [...layout.pages];
  const at = pages.findIndex((p) => p.id === id);
  const to = at + by;
  if (at < 1 || to < 1 || to >= pages.length) return layout;
  [pages[at], pages[to]] = [pages[to], pages[at]];
  return { ...layout, pages };
}

export function hidePage(layout: Layout, id: string, hidden: boolean): Layout {
  return withProject(layout, id, (p) => hide(p, hidden));
}

export function renameSection(layout: Layout, project: string, id: string, title: string) {
  const name = title.trim();
  if (!name) return layout;
  return withSection(layout, project, id, (s) => ({ ...s, title: name }));
}

/** A section one place up (-1) or down (1) among its project's sections. */
export function moveSection(layout: Layout, project: string, id: string, by: -1 | 1): Layout {
  return withProject(layout, project, (p) => {
    const sections = [...p.sections];
    const at = sections.findIndex((s) => s.id === id);
    const to = at + by;
    if (at < 0 || to < 0 || to >= sections.length) return p;
    [sections[at], sections[to]] = [sections[to], sections[at]];
    return { ...p, sections };
  });
}

export function hideSection(layout: Layout, project: string, id: string, hidden: boolean) {
  return withSection(layout, project, id, (s) => hide(s, hidden));
}

/**
 * A new section at the end: entries, or a journal with the Blank template's columns when the
 * project has none. Null when the project is full or already has a journal.
 */
export function addSection(
  layout: Layout,
  project: string,
  title: string,
  kind: "notes" | "journal",
  lang: Lang,
): Layout | null {
  const page = layout.pages.find((p) => p.id === project);
  const name = title.trim();
  if (page?.kind !== "project" || !name || page.sections.length >= MOST_SECTIONS) return null;
  if (kind === "journal" && page.sections.some((s) => s.kind === "journal")) return null;
  const section: Section = { id: newId(name, "section"), title: name, kind };
  if (kind === "journal") {
    const blank = builtInTemplates(lang).find((t) => t.id === "blank")!;
    section.fields = blank.sections.find((s) => s.kind === "journal")!.fields;
  }
  return withProject(layout, project, (p) => ({ ...p, sections: [...p.sections, section] }));
}

/**
 * The project's shown sections as a template of the notebook's own, named as the project, with
 * a number when a template has that name. Null when the notebook has all the templates it can,
 * or the project shows no section.
 */
export function saveTemplate(layout: Layout, project: string, lang: Lang): Layout | null {
  const page = layout.pages.find((p) => p.id === project);
  const templates = layout.templates ?? [];
  if (page?.kind !== "project" || templates.length >= MOST_TEMPLATES) return null;
  const sections = page.sections
    .filter((s) => !s.hidden)
    .map(({ id: _, hidden: __, ...section }) => section);
  if (!sections.length) return null;
  const taken = new Set([...builtInTemplates(lang), ...templates].map((t) => t.title));
  let title = page.title;
  for (let n = 2; taken.has(title); n++) title = `${page.title.slice(0, 36)} ${n}`;
  const template = { id: newId(page.title, "template"), title, sections };
  return { ...layout, templates: [...templates, template] };
}

/** What a section holds: its entries or quotes, or the days its journal has something on. */
export function sectionCount(sheet: Sheet, project: string, section: Section): number {
  let count = 0;
  const fields = (section.fields ?? []).map((f) => f.id);
  for (const [row, cells] of sheet.rows(project)) {
    if (
      section.kind === "journal"
        ? /^\d{4}-\d{2}-\d{2}$/.test(row) && fields.some((f) => cells.get(f))
        : row.startsWith(`${section.id}/`)
    )
      count++;
  }
  return count;
}
