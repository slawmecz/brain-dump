export type Cells = Map<string, string>;

/** The longest note the server keeps. A longer one stays on the device it was typed on. */
export const NOTE_LIMIT = 100_000;

/** A UTF-16 pair, or half of one alone, as an odd keyboard or a cut-off paste can leave. */
const HALVES = /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g;

/**
 * The text with each half of a pair made one replacement sign. The database would keep three
 * of them, so the device and the server both do this first and hold the same text.
 */
export const wellFormed = (text: string) =>
  text.replace(HALVES, (c) => (c.length === 2 ? c : "\uFFFD"));

/** How long someone may type on in a cell and still make one version of its history. */
export const VERSION_GAP = 10 * 60_000;

const NO_ROWS: ReadonlyMap<string, Cells> = new Map();

/** Every value the user typed, as page -> row -> column -> text. Empty text means no cell. */
export class Sheet {
  private pages = new Map<string, Map<string, Cells>>();

  get(page: string, row: string, col: string): string {
    return this.pages.get(page)?.get(row)?.get(col) ?? "";
  }

  set(page: string, row: string, col: string, value: string): void {
    let rows = this.pages.get(page);
    if (!value) {
      const cells = rows?.get(row);
      cells?.delete(col);
      if (cells && !cells.size) rows!.delete(row);
      return;
    }
    if (!rows) this.pages.set(page, (rows = new Map()));
    let cells = rows.get(row);
    if (!cells) rows.set(row, (cells = new Map()));
    cells.set(col, value);
  }

  rows(page: string): ReadonlyMap<string, Cells> {
    return this.pages.get(page) ?? NO_ROWS;
  }
}

/** Row ids for things the user adds (list rows, items): sortable by creation time. */
export function newRowId(now = Date.now()): string {
  return now.toString(36).padStart(9, "0") + Math.random().toString(36).slice(2, 6);
}

/** The year a cell belongs to, so old years can stay on disk until they are opened. */
export function cellYear(row: string, col: string): string {
  return /^\d{4}-/.test(row) ? row.slice(0, 4) : /^\d{4}-/.test(col) ? col.slice(0, 4) : "";
}
