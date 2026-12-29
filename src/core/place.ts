import { dayKey, MONTH_NAMES, type Lang } from "./dates.ts";
import { hiddenParts, type Field, type Layout, type Page } from "./layout.ts";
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
    changePage: (p: string) => `Zmieniono ustawienia zakładki ${p}`,
    fontSize: (a: number, b: number) => `Zmieniono wielkość liter z ${a} na ${b}`,
    language: "Zmieniono język",
    nothing: "Zapisano układ bez zmian",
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
    changePage: (p: string) => `Changed the settings of ${p}`,
    fontSize: (a: number, b: number) => `Changed the text size from ${a} to ${b}`,
    language: "Changed the language",
    nothing: "Saved the layout without changes",
  },
};

const quoted = (text: string) => `»${text}«`;
const named = (field: Field) => quoted(field.label || field.id);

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
  const label = (fields: Field[] | undefined, id: string) =>
    fields?.find((f) => f.id === id)?.label || id;
  const itemColumn = (id: string) =>
    Object.hasOwn(ITEM_COLUMNS[lang], id) ? ITEM_COLUMNS[lang][id] : id;
  const item = () => sheet.get(page.id, row, "name") || row;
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
        ? WORDS[lang].row
        : found.f.type === "date" && DAY.test(found.text)
          ? dayText(found.text, lang)
          : short(found.text);
      where = [...(month ? [monthText(month[1], lang)] : []), name, label(page.fields, col)];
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
function settings(page: Page, kept: Set<string>): string {
  const keep = (fields: Field[] | undefined) =>
    fields?.filter((f) => kept.has(f.id)).map((f) => ({ ...f, label: "" }));
  return stable({
    ...page,
    title: "",
    ...("fields" in page ? { fields: keep(page.fields) } : {}),
    ...(page.kind === "list" ? { monthFields: keep(page.monthFields) } : {}),
  });
}

export const sameLayout = (a: Layout, b: Layout) => stable(a) === stable(b);

/** What a new version of the layout changed, in a few plain sentences. */
export function layoutChanges(before: Layout | null, after: Layout, lang: Lang): string[] {
  if (!before) return [];
  const w = WORDS[lang];
  const out: string[] = [];
  if (before.fontSize !== after.fontSize) out.push(w.fontSize(before.fontSize, after.fontSize));
  if (before.lang !== after.lang) out.push(w.language);
  const hidden = new Set(hiddenParts(before, after));
  for (const page of before.pages) {
    if (hidden.has(page.id)) {
      out.push(w.hidePage(quoted(page.title)));
      continue;
    }
    const next = after.pages.find((p) => p.id === page.id)!;
    const where = quoted(next.title);
    if (next.title !== page.title) out.push(w.renamePage(quoted(page.title), where));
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
      if (hidden.has(`${page.id}/${field.id}`)) out.push(w.hideColumn(named(field), where));
    }
    if (settings(page, kept) !== settings(next, kept)) out.push(w.changePage(where));
  }
  for (const page of after.pages) {
    const old = before.pages.find((p) => p.id === page.id);
    if (old?.kind !== page.kind) out.push(w.addPage(quoted(page.title)));
  }
  const order = (layout: Layout, known: Layout) =>
    layout.pages
      .map((p) => p.id)
      .filter((id) => !hidden.has(id) && known.pages.some((p) => p.id === id))
      .join();
  if (order(before, after) !== order(after, before)) out.push(w.movePages);
  return out.length ? out : [w.nothing];
}
