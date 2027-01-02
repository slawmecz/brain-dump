import { dayKey, MONTH_NAMES, type Lang } from "./dates.ts";
import {
  hiddenParts,
  type Field,
  type Layout,
  type Page,
  type PageOf,
  type Section,
} from "./layout.ts";
import type { Sheet } from "./sheet.ts";

/** Month names as in "12 stycznia". */
const OF_MONTH: Record<Lang, string[]> = {
  pl: [
    "stycznia",
    "lutego",
    "marca",
    "kwietnia",
    "maja",
    "czerwca",
    "lipca",
    "sierpnia",
    "września",
    "października",
    "listopada",
    "grudnia",
  ],
  en: MONTH_NAMES.en,
};

/** The columns every item of a yearly table has besides its days. */
const ITEM_COLUMNS: Record<Lang, Record<string, string>> = {
  pl: { name: "nazwa", group: "grupa", show: "liczenie", order: "kolejność", hidden: "ukrycie" },
  en: { name: "name", group: "group", show: "counting", order: "order", hidden: "hidden" },
};

const WORDS = {
  pl: {
    row: "wiersz",
    addPage: (p: string) => `Dodano zakładkę ${p}`,
    hidePage: (p: string) => `Ukryto zakładkę ${p}`,
    renamePage: (a: string, b: string) => `Zmieniono nazwę zakładki ${a} na ${b}`,
    movePages: "Zmieniono kolejność zakładek",
    addColumn: (c: string, p: string) => `Dodano kolumnę ${c} w zakładce ${p}`,
    hideColumn: (c: string, p: string) => `Ukryto kolumnę ${c} w zakładce ${p}`,
    renameColumn: (a: string, b: string, p: string) =>
      `Zmieniono nazwę kolumny ${a} na ${b} w zakładce ${p}`,
    moveColumns: (p: string) => `Zmieniono kolejność kolumn w zakładce ${p}`,
    changePage: (p: string) => `Zmieniono ustawienia zakładki ${p}`,
    showPage: (p: string) => `Pokazano znowu zakładkę ${p}`,
    clockifyOn: (p: string) => `Godziny w projekcie ${p} biorą się teraz z Clockify`,
    clockifyOff: (p: string) => `Godziny w projekcie ${p} znowu wpisuje się ręcznie`,
    addSection: (s: string, p: string) => `Dodano sekcję ${s} w projekcie ${p}`,
    hideSection: (s: string, p: string) => `Ukryto sekcję ${s} w projekcie ${p}`,
    showSection: (s: string, p: string) => `Pokazano znowu sekcję ${s} w projekcie ${p}`,
    renameSection: (a: string, b: string, p: string) =>
      `Zmieniono nazwę sekcji ${a} na ${b} w projekcie ${p}`,
    moveSections: (p: string) => `Zmieniono kolejność sekcji w projekcie ${p}`,
    templates: "Zmieniono szablony projektów",
    fontSize: (a: number, b: number) => `Zmieniono wielkość liter z ${a} na ${b}`,
    language: "Zmieniono język",
    nothing: "Zapisano układ bez zmian",
    task: "zadanie",
    entry: "wpis",
    deskColumns: { task: "treść", now: "teraz", done: "zrobione" } as Record<string, string>,
    entryColumns: { title: "tytuł", text: "tekst" } as Record<string, string>,
  },
  en: {
    row: "row",
    addPage: (p: string) => `Added the tab ${p}`,
    hidePage: (p: string) => `Hid the tab ${p}`,
    renamePage: (a: string, b: string) => `Renamed the tab ${a} to ${b}`,
    movePages: "Changed the order of the tabs",
    addColumn: (c: string, p: string) => `Added the column ${c} to ${p}`,
    hideColumn: (c: string, p: string) => `Hid the column ${c} in ${p}`,
    renameColumn: (a: string, b: string, p: string) => `Renamed the column ${a} to ${b} in ${p}`,
    moveColumns: (p: string) => `Changed the order of the columns in ${p}`,
    changePage: (p: string) => `Changed the settings of ${p}`,
    showPage: (p: string) => `Showed the tab ${p} again`,
    clockifyOn: (p: string) => `The hours of ${p} come from Clockify now`,
    clockifyOff: (p: string) => `The hours of ${p} are typed by hand again`,
    addSection: (s: string, p: string) => `Added the section ${s} to ${p}`,
    hideSection: (s: string, p: string) => `Hid the section ${s} in ${p}`,
    showSection: (s: string, p: string) => `Showed the section ${s} in ${p} again`,
    renameSection: (a: string, b: string, p: string) => `Renamed the section ${a} to ${b} in ${p}`,
    moveSections: (p: string) => `Changed the order of the sections in ${p}`,
    templates: "Changed the project templates",
    fontSize: (a: number, b: number) => `Changed the text size from ${a} to ${b}`,
    language: "Changed the language",
    nothing: "Saved the layout without changes",
    task: "task",
    entry: "entry",
    deskColumns: { task: "text", now: "now", done: "done" } as Record<string, string>,
    entryColumns: { title: "title", text: "text" } as Record<string, string>,
  },
};

type Words = (typeof WORDS)[Lang];

const quoted = (text: string) => `»${text}«`;
const named = (field: { id: string; label: string }) => quoted(field.label || field.id);

export function dayText(key: string, lang: Lang): string {
  const [year, month, day] = key.split("-").map(Number);
  return `${day} ${OF_MONTH[lang][month - 1]} ${year}`;
}

export function monthText(key: string, lang: Lang): string {
  const [year, month] = key.split("-").map(Number);
  const name = MONTH_NAMES[lang][month - 1];
  return `${lang === "pl" ? name.toLowerCase() : name} ${year}`;
}

/** The first line of a text, cut after a whole word when it is long. */
function short(text: string): string {
  const line = text.trim().split("\n")[0];
  if (line.length <= 30) return line;
  const cut = line.slice(0, 30);
  const space = cut.lastIndexOf(" ");
  return `${space > 15 ? cut.slice(0, space) : cut}…`;
}

/** A moment as "12 stycznia 2027, 14:05", in this device's time. */
export function momentText(at: number, lang: Lang): string {
  const d = new Date(at);
  const day = dayKey(d.getFullYear(), d.getMonth() + 1, d.getDate());
  return `${dayText(day, lang)}, ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

/** The columns of a page, each id once: a list may use an id again for its month columns. */
function columns(page: Page): Field[] {
  const all = [
    ...("fields" in page ? page.fields : []),
    ...(page.kind === "list" ? (page.monthFields ?? []) : []),
  ];
  return all.filter((field, i) => all.findIndex((f) => f.id === field.id) === i);
}

/**
 * Where a cell is, as a person sees it: "Praca · 12 stycznia 2027 · Godz.". A cell of a tab
 * or column the layout no longer shows is named by its ids.
 */
export function cellPlace(
  layout: Layout | null,
  sheet: Sheet,
  cell: { page: string; row: string; col: string },
  lang: Lang,
): string {
  const { row, col } = cell;
  const page = layout?.pages.find((p) => p.id === cell.page);
  if (!page) return [cell.page, row, col].join(" · ");
  const label = (fields: { id: string; label: string }[] | undefined, id: string) =>
    fields?.find((f) => f.id === id)?.label || id;
  const itemColumn = (id: string) =>
    Object.hasOwn(ITEM_COLUMNS[lang], id) ? ITEM_COLUMNS[lang][id] : id;
  const item = () => sheet.get(page.id, row, "name") || row;
  const w = WORDS[lang];
  let where: string[];
  switch (page.kind) {
    case "days":
      where = [DAY.test(row) ? dayText(row, lang) : row, label(page.fields, col)];
      break;
    case "months":
      where = [MONTH.test(row) ? monthText(row, lang) : row, label(page.fields, col)];
      break;
    case "items":
      where = [item(), DAY.test(col) ? dayText(col, lang) : itemColumn(col)];
      break;
    case "ledger": {
      const money = /^(\d{4}-\d{2}):(.+)$/.exec(col);
      where = [
        item(),
        money ? `${monthText(money[1], lang)}, ${label(page.fields, money[2])}` : itemColumn(col),
      ];
      break;
    }
    case "list": {
      if (MONTH.test(row)) {
        where = [monthText(row, lang), label(page.monthFields, col)];
        break;
      }
      const month = /^(\d{4}-\d{2})\//.exec(row);
      // A list row has no name of its own: another text in it tells which one it is, a column
      // of words before a date or a number.
      const others = page.fields.filter((f) => f.id !== col && !f.formula);
      const words = others.filter((f) => !f.type || f.type === "text");
      const found = [...words, ...others]
        .map((f) => ({ f, text: sheet.get(page.id, row, f.id) }))
        .find(({ text }) => text);
      const name = !found
        ? w.row
        : found.f.type === "date" && DAY.test(found.text)
          ? dayText(found.text, lang)
          : short(found.text);
      where = [...(month ? [monthText(month[1], lang)] : []), name, label(page.fields, col)];
      break;
    }
    case "desk":
      where = [short(sheet.get(page.id, row, "task")) || w.task, w.deskColumns[col] ?? col];
      break;
    case "project": {
      const slash = row.indexOf("/");
      if (slash < 0) {
        const journal = page.sections.find((s) => s.kind === "journal");
        where = [
          ...(journal ? [journal.title] : []),
          DAY.test(row) ? dayText(row, lang) : row,
          label(journal?.fields, col),
        ];
        break;
      }
      const section = page.sections.find((s) => s.id === row.slice(0, slash));
      // A quote has no title: its first words say which one it is.
      const name = sheet.get(page.id, row, section?.kind === "quotes" ? "text" : "title");
      where = [
        section?.title ?? row.slice(0, slash),
        short(name) || w.entry,
        w.entryColumns[col] ?? col,
      ];
      break;
    }
  }
  return [page.title, ...where].join(" · ");
}

/** JSON with the keys of every object sorted, so the same layout always reads the same. */
const stable = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );

/** A page without what is named on its own: the title, column labels, new and hidden columns. */
/** What a tab is set to, leaving out its name, the names of its columns and their order. */
function settings(page: Page, kept: Set<string>): string {
  const keep = (fields: Field[] | undefined) =>
    fields
      ?.filter((f) => kept.has(f.id))
      .map((f) => ({ ...f, label: "" }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return stable({
    ...page,
    title: "",
    ...("fields" in page ? { fields: keep(page.fields) } : {}),
    ...(page.kind === "list" ? { monthFields: keep(page.monthFields) } : {}),
  });
}

export const sameLayout = (a: Layout, b: Layout) => stable(a) === stable(b);

/** A section without what is named on its own: the title, column labels, new and hidden columns. */
const sectionSettings = (section: Section, kept: Set<string>) =>
  stable({
    hint: section.hint,
    fields: section.fields?.filter((f) => kept.has(f.id)).map((f) => ({ ...f, label: "" })),
  });

/** What changed in a project's sections and in its journal's columns. */
function sectionChanges(
  page: PageOf<"project">,
  next: PageOf<"project">,
  where: string,
  w: Words,
): string[] {
  const out: string[] = [];
  let settingsChanged = page.note !== next.note;
  for (const section of next.sections) {
    const old = page.sections.find((s) => s.id === section.id);
    if (old?.kind !== section.kind) out.push(w.addSection(quoted(section.title), where));
  }
  for (const section of page.sections) {
    const now = next.sections.find((s) => s.id === section.id);
    if (now?.kind !== section.kind) {
      if (!section.hidden) out.push(w.hideSection(quoted(section.title), where));
      continue;
    }
    if (now.hidden && !section.hidden) out.push(w.hideSection(quoted(section.title), where));
    if (section.hidden && !now.hidden) out.push(w.showSection(quoted(now.title), where));
    if (now.title !== section.title) {
      out.push(w.renameSection(quoted(section.title), quoted(now.title), where));
    }
    const was = new Map((section.fields ?? []).map((f) => [f.id, f]));
    const kept = new Set<string>();
    for (const field of now.fields ?? []) {
      const old = was.get(field.id);
      if (!old) {
        out.push(w.addColumn(named(field), where));
        continue;
      }
      kept.add(field.id);
      if (old.label !== field.label) out.push(w.renameColumn(named(old), named(field), where));
    }
    for (const field of section.fields ?? []) {
      if (!kept.has(field.id)) out.push(w.hideColumn(named(field), where));
    }
    if (sectionSettings(section, kept) !== sectionSettings(now, kept)) settingsChanged = true;
  }
  const order = (from: PageOf<"project">, other: PageOf<"project">) =>
    from.sections
      .map((s) => s.id)
      .filter((id) => other.sections.some((s) => s.id === id))
      .join();
  if (order(page, next) !== order(next, page)) out.push(w.moveSections(where));
  if (settingsChanged) out.push(w.changePage(where));
  return out;
}

/** What a new version of the layout changed, in a few plain sentences. */
export function layoutChanges(before: Layout | null, after: Layout, lang: Lang): string[] {
  if (!before) return [];
  const w = WORDS[lang];
  const out: string[] = [];
  if (before.fontSize !== after.fontSize) out.push(w.fontSize(before.fontSize, after.fontSize));
  if (before.lang !== after.lang) out.push(w.language);
  const hidden = hiddenParts(before, after);
  const gone = (page: string, column?: string) =>
    hidden.some((p) => p.page === page && p.column === column && !p.section);
  for (const page of before.pages) {
    if (gone(page.id)) {
      out.push(w.hidePage(quoted(page.title)));
      continue;
    }
    // Only a hidden project can leave without being named: nobody saw it.
    const next = after.pages.find((p) => p.id === page.id);
    if (next?.kind !== page.kind) continue;
    const where = quoted(next.title);
    if (next.title !== page.title) out.push(w.renamePage(quoted(page.title), where));
    if (page.kind === "project" && next.kind === "project") {
      if (page.hidden && !next.hidden) out.push(w.showPage(where));
      if ((page.clockify ?? "") !== (next.clockify ?? "")) {
        out.push(next.clockify ? w.clockifyOn(where) : w.clockifyOff(where));
      }
      out.push(...sectionChanges(page, next, where, w));
      continue;
    }
    const was = new Map(columns(page).map((f) => [f.id, f]));
    const kept = new Set<string>();
    for (const field of columns(next)) {
      const old = was.get(field.id);
      if (!old) {
        out.push(w.addColumn(named(field), where));
        continue;
      }
      kept.add(field.id);
      if (old.label !== field.label) {
        out.push(w.renameColumn(named(old), named(field), where));
      }
    }
    for (const field of columns(page)) {
      if (gone(page.id, field.id)) out.push(w.hideColumn(named(field), where));
    }
    const columnOrder = (p: Page) => columns(p).flatMap((f) => (kept.has(f.id) ? [f.id] : []));
    if (columnOrder(page).join() !== columnOrder(next).join()) out.push(w.moveColumns(where));
    if (settings(page, kept) !== settings(next, kept)) out.push(w.changePage(where));
  }
  for (const page of after.pages) {
    const old = before.pages.find((p) => p.id === page.id);
    if (old?.kind !== page.kind) out.push(w.addPage(quoted(page.title)));
  }
  if (stable(before.templates ?? []) !== stable(after.templates ?? [])) out.push(w.templates);
  const order = (layout: Layout, known: Layout) =>
    layout.pages
      .map((p) => p.id)
      .filter((id) => !gone(id) && known.pages.some((p) => p.id === id))
      .join();
  if (order(before, after) !== order(after, before)) out.push(w.movePages);
  return out.length ? out : [w.nothing];
}
