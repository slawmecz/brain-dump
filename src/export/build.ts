import { dayKey } from "../core/dates.ts";
import { checkLayout, hasDesk, type Layout } from "../core/layout.ts";
import { Sheet } from "../core/sheet.ts";
import { csv } from "./csv.ts";
import { langOf, NAMES } from "./names.ts";
import { readme } from "./readme.ts";
import { pageTables, shownBy } from "./tables.ts";
import { MAX_TEXT, xlsx, type Value, type Worksheet } from "./xlsx.ts";
import { zip } from "./zip.ts";

export interface ExportCell {
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
}

export interface ExportData {
  /** ms since 1970 UTC */
  exportedAt: number;
  account: { id: number; email: string; name: string };
  /** The current layout; null when none is stored. */
  layout: Layout | null;
  layoutVersion: number;
  /** Every version the device knows, maybe just the current one. */
  layouts: { version: number; at?: number; layout: unknown }[];
  /** Every stored cell, all years, also of hidden columns and tabs; "" is a cleared cell. */
  cells: ExportCell[];
  /** Every known version of every cell (may be empty). */
  history: ExportCell[];
  /** False when the device had only its own edits. */
  historyComplete: boolean;
  /** Edits typed on this device, sent or not. */
  log: (ExportCell & { sent: boolean })[];
}

const CELL_COLUMNS = ["page", "row", "col", "value", "changed"];

function changed(at: number): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? String(at) : date.toISOString();
}

const cellRow = (c: ExportCell) => [c.page, c.row, c.col, c.value, changed(c.at)];

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const byCell = (a: ExportCell, b: ExportCell) =>
  compare(a.page, b.page) || compare(a.row, b.row) || compare(a.col, b.col);

const csvText = (value: Value) =>
  typeof value === "object" ? dayKey(value.year, value.month, value.day) : String(value);

/** "notatki-anna-zolc-lecka-2027-01-04.zip" for Anna Żółć-Łęcka, on the day of the export. */
function fileName(prefix: string, name: string, date: Date): string {
  const slug = name
    .toLowerCase()
    .replaceAll("ł", "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");
  const day = dayKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
  return slug ? `${prefix}-${slug}-${day}.zip` : `${prefix}-${day}.zip`;
}

/**
 * The export: every note with its history in files that need no app to read (the readme says
 * what each holds), named in the account's language. notes.json keeps everything as it was; the
 * tables are for Excel and Notion.
 */
export function buildExport(data: ExportData): { name: string; bytes: Uint8Array<ArrayBuffer> } {
  const date = new Date(data.exportedAt);
  const checked = data.layout ? checkLayout(data.layout) : null;
  const layout = checked?.ok ? checked.layout : null;
  const lang = langOf(data.layout);
  const names = NAMES[lang];

  // In time order, so that if a cell came twice its later value counts, as in the app.
  const sheet = new Sheet();
  for (const c of [...data.cells].sort((a, b) => a.at - b.at))
    sheet.set(c.page, c.row, c.col, c.value);

  const today = { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
  const tables = layout ? pageTables(layout, sheet, today) : [];
  const shown = layout ? shownBy(layout, sheet) : () => false;
  const hidden = data.cells.filter((c) => c.value !== "" && !shown(c)).sort(byCell);
  const history = [...data.history].sort((a, b) => a.at - b.at || byCell(a, b));

  const sheets: Worksheet[] = tables.length
    ? tables.map(({ name, suffix, fallback, header, rows }) => ({
        name,
        suffix,
        fallback,
        rows: [header, ...rows],
      }))
    : [
        {
          name: lang === "en" ? "Notes" : "Notatki",
          rows: [CELL_COLUMNS, ...hidden.map(cellRow)],
        },
      ];

  const notes = {
    format: "notatki-export",
    version: 1,
    exportedAt: data.exportedAt,
    account: data.account,
    historyComplete: data.historyComplete,
    layoutVersion: data.layoutVersion,
    layout: data.layout,
    layouts: data.layouts,
    cells: data.cells,
    history: data.history,
    log: data.log,
  };

  const text = readme({
    lang,
    date,
    email: data.account.email,
    tabs: layout?.pages.length ?? 0,
    notes: data.cells.filter((c) => c.value !== "").length,
    versions: data.history.length,
    unsent: data.log.filter((edit) => !edit.sent).length,
    historyComplete: data.historyComplete,
    layout: checked && !checked.ok ? "broken" : tables.length ? "ok" : "none",
    tables: tables.map((t) => ({ file: t.file, title: t.name + t.suffix })),
    projects: !!layout && hasDesk(layout),
    hidden: hidden.length,
    shortened: sheets.some((s) =>
      s.rows.some((row) => row.some((v) => typeof v === "string" && v.length > MAX_TEXT)),
    ),
  });

  const bytes = zip(
    [
      { name: names.readme, data: text },
      { name: "notes.json", data: JSON.stringify(notes, null, 2) + "\n" },
      { name: names.workbook, data: xlsx(sheets, date) },
      ...tables.map((t) => ({
        name: `${names.folder}/${t.file}.csv`,
        data: csv([t.header, ...t.rows.map((row) => row.map(csvText))]),
      })),
      {
        name: `${names.folder}/${names.hidden}.csv`,
        data: csv([CELL_COLUMNS, ...hidden.map(cellRow)]),
      },
      { name: names.history, data: csv([CELL_COLUMNS, ...history.map(cellRow)]) },
    ],
    date,
  );
  return { name: fileName(names.zip, data.account.name, date), bytes };
}
