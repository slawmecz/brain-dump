import { itemsOf } from "./items.ts";
import { checkLayout, type Field, type Layout, type Page, type PageOf } from "./layout.ts";
import type { Sheet } from "./sheet.ts";
import { newId } from "./starters.ts";

/**
 * Changing the tables of a paper notebook by hand. A ledger, formulas, groups and monthly
 * lists come only by asking the assistant; by hand one makes the four plain shapes, adds,
 * renames, moves and hides tabs and columns, and moves or hides the rows of a yearly table.
 */

/** Things in rows, the days of a month, the months of a year, a whole year with a mark a day. */
export type Shape = "list" | "days" | "months" | "items";

export type ColumnType = "text" | "number" | "time" | "mark" | "date";

export interface NewColumn {
  label: string;
  type: ColumnType;
  /** For a number: its sum at the bottom of the table. */
  sum?: boolean;
}

/** A table whose columns can be changed by hand. */
export type Columns = PageOf<"days"> | PageOf<"months"> | PageOf<"list">;

export const hasColumns = (page: Page): page is Columns =>
  page.kind === "days" || page.kind === "months" || page.kind === "list";

/** Why a column stays: it is the table's last one, or a formula or the table itself uses it. */
export type Kept = "last" | "used";

/** The layout when the app can still show it, else null: nothing invalid is ever saved. */
const valid = (layout: Layout): Layout | null => (checkLayout(layout).ok ? layout : null);

const tableOf = (layout: Layout, id: string) => {
  const page = layout.pages.find((p) => p.id === id);
  return page && hasColumns(page) ? page : undefined;
};

const withTable = (layout: Layout, id: string, change: (page: Columns) => Columns): Layout => ({
  ...layout,
  pages: layout.pages.map((p) => (p.id === id && hasColumns(p) ? change(p) : p)),
});

function newColumn({ label, type, sum }: NewColumn): Field | null {
  const name = label.trim();
  if (!name) return null;
  const field: Field = { id: newId(name, "column"), label: name };
  if (type !== "text") field.type = type;
  if (type === "number" && sum) field.bottom = [{ fn: "sum" }];
  return field;
}

/**
 * A new tab at the end, with the columns that have a name; a whole year has its days for
 * columns. Null without a name, without a column, or when the notebook can take no more.
 */
export function addTable(
  layout: Layout,
  title: string,
  shape: Shape,
  columns: NewColumn[],
): Layout | null {
  const name = title.trim();
  if (!name) return null;
  const id = newId(name, "table");
  if (shape === "items") {
    return valid({ ...layout, pages: [...layout.pages, { id, title: name, kind: shape }] });
  }
  const fields = columns.flatMap((column) => newColumn(column) ?? []);
  if (!fields.length) return null;
  return valid({ ...layout, pages: [...layout.pages, { id, title: name, kind: shape, fields }] });
}

/** A column at the end of the table. Null without a name or when the table is full. */
export function addColumn(layout: Layout, page: string, column: NewColumn): Layout | null {
  const field = newColumn(column);
  if (!field || !tableOf(layout, page)) return null;
  return valid(withTable(layout, page, (p) => ({ ...p, fields: [...p.fields, field] })));
}

/** A tab under a new name; a name of spaces leaves it as it was. */
export function renameTab(layout: Layout, id: string, title: string): Layout | null {
  const name = title.trim();
  if (!name || !layout.pages.some((p) => p.id === id)) return layout;
  return valid({
    ...layout,
    pages: layout.pages.map((p) => (p.id === id ? { ...p, title: name } : p)),
  });
}

export function renameColumn(
  layout: Layout,
  page: string,
  column: string,
  label: string,
): Layout | null {
  const name = label.trim();
  if (!name || !tableOf(layout, page)?.fields.some((f) => f.id === column)) return layout;
  return valid(
    withTable(layout, page, (p) => ({
      ...p,
      fields: p.fields.map((f) => (f.id === column ? { ...f, label: name } : f)),
    })),
  );
}

function swap<T>(list: T[], at: number, by: -1 | 1): T[] | null {
  const to = at + by;
  if (at < 0 || to < 0 || to >= list.length) return null;
  const moved = [...list];
  [moved[at], moved[to]] = [moved[to], moved[at]];
  return moved;
}

/** A tab one place to the left (-1) or right (1). */
export function moveTab(layout: Layout, id: string, by: -1 | 1): Layout | null {
  const pages = swap(
    layout.pages,
    layout.pages.findIndex((p) => p.id === id),
    by,
  );
  return pages ? valid({ ...layout, pages }) : layout;
}

export function moveColumn(layout: Layout, page: string, column: string, by: -1 | 1): Layout {
  const table = tableOf(layout, page);
  const fields =
    table &&
    swap(
      table.fields,
      table.fields.findIndex((f) => f.id === column),
      by,
    );
  return fields ? withTable(layout, page, (p) => ({ ...p, fields })) : layout;
}

/**
 * The notebook without the tab. What was written in it stays stored, and an earlier layout
 * from History brings it back. Null for the only tab.
 */
export function hideTab(layout: Layout, id: string): Layout | null {
  if (!layout.pages.some((p) => p.id === id)) return layout;
  if (layout.pages.length < 2) return null;
  return valid({ ...layout, pages: layout.pages.filter((p) => p.id !== id) });
}

/** The table without the column, its notes kept as with a tab; or why it stays. */
export function hideColumn(layout: Layout, page: string, column: string): Layout | Kept {
  const table = tableOf(layout, page);
  if (!table?.fields.some((f) => f.id === column)) return layout;
  if (table.fields.length < 2) return "last";
  const next = withTable(layout, page, (p) => ({
    ...p,
    fields: p.fields.filter((f) => f.id !== column),
  }));
  return valid(next) ?? "used";
}

/** A row of a yearly table, by its cells: page, row, column, value. */
export type RowCell = [string, string, string, string];

/**
 * What moves a row of a yearly table one place up (-1) or down (1) among the rows of its
 * group: every row of the group gets its place, so no two can share one.
 */
export function moveRow(page: PageOf<"items">, sheet: Sheet, id: string, by: -1 | 1): RowCell[] {
  const items = itemsOf(page, sheet);
  const group = items.filter((item) => item.group === items.find((i) => i.id === id)?.group);
  const moved = swap(
    group,
    group.findIndex((item) => item.id === id),
    by,
  );
  if (!moved) return [];
  return moved.flatMap((item, i): RowCell[] =>
    item.order === i + 1 ? [] : [[page.id, item.id, "order", String(i + 1)]],
  );
}

/** The rows of a yearly table one has hidden: their marks stay, "Show" brings them back. */
export function hiddenRows(page: PageOf<"items">, sheet: Sheet): { id: string; name: string }[] {
  const rows: { id: string; name: string }[] = [];
  for (const [id, cells] of sheet.rows(page.id)) {
    if (cells.get("hidden")) rows.push({ id, name: cells.get("name") ?? "" });
  }
  return rows;
}
