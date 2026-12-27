import type { Layout } from "../core/layout";
import { cellYear, Sheet } from "../core/sheet";
import {
  cellsOfYear,
  clearAll,
  dirtyCells,
  getMeta,
  openDb,
  putCells,
  setMeta,
  type StoredCell,
} from "./db";

export interface User {
  id: number;
  email: string;
  name: string;
  ai: boolean;
}

export interface CellValue {
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
}

export const cellKey = (page: string, row: string, col: string) =>
  `${page}\u001f${row}\u001f${col}`;

/** The notes in memory, saved to IndexedDB on every change and sent to the server by the syncer. */
export class Store {
  readonly sheet = new Sheet();
  layout: Layout | null = null;
  layoutVersion = 0;
  user: User | null = null;
  cursor = 0;
  /** Called after each local edit, so the syncer can send it. */
  onEdit: (() => void) | null = null;
  private unsent = new Map<string, StoredCell>();
  private years = new Set<string>();
  private listeners = new Set<() => void>();

  private constructor(private db: IDBDatabase) {}

  static async open(name?: string, now = new Date()): Promise<Store> {
    const store = new Store(await openDb(name));
    const [layout, user, cursor] = await Promise.all([
      getMeta<{ version: number; data: Layout }>(store.db, "layout"),
      getMeta<User>(store.db, "user"),
      getMeta<number>(store.db, "cursor"),
    ]);
    store.layout = layout?.data ?? null;
    store.layoutVersion = layout?.version ?? 0;
    store.user = user ?? null;
    store.cursor = cursor ?? 0;
    for (const cell of await dirtyCells(store.db)) store.unsent.set(cell.k, cell);
    const year = now.getFullYear();
    await store.loadYears(["", String(year), String(year - 1)]);
    return store;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed() {
    for (const listener of this.listeners) listener();
  }

  /** Older years stay on disk until a page needs them. */
  async loadYears(years: string[]): Promise<void> {
    const missing = years.filter((y) => !this.years.has(y));
    if (!missing.length) return;
    for (const y of missing) this.years.add(y);
    const found = await Promise.all(missing.map((y) => cellsOfYear(this.db, y)));
    for (const cell of found.flat()) this.sheet.set(cell.page, cell.row, cell.col, cell.value);
    this.changed();
  }

  /** Something the user typed. */
  set(page: string, row: string, col: string, value: string, at = Date.now()): void {
    if (this.sheet.get(page, row, col) === value) return;
    this.sheet.set(page, row, col, value);
    const cell: StoredCell = {
      k: cellKey(page, row, col),
      page,
      row,
      col,
      value,
      at,
      dirty: 1,
      y: cellYear(row, col),
    };
    this.unsent.set(cell.k, cell);
    void putCells(this.db, [cell]);
    this.changed();
    this.onEdit?.();
  }

  unsentCells(): StoredCell[] {
    return [...this.unsent.values()];
  }

  /** The server has these now, unless they were changed again in the meantime. */
  async confirm(sent: StoredCell[]): Promise<void> {
    const clean: StoredCell[] = [];
    for (const cell of sent) {
      const current = this.unsent.get(cell.k);
      if (current && current.at === cell.at && current.value === cell.value) {
        this.unsent.delete(cell.k);
        clean.push({ ...current, dirty: 0 });
      }
    }
    if (clean.length) await putCells(this.db, clean);
  }

  /**
   * Values from the server (other devices, the assistant). An edit here that is not sent yet
   * stays: the server compares the two when it gets it and sends back the one that won.
   */
  async receive(cells: CellValue[], cursor: number): Promise<void> {
    const stored: StoredCell[] = [];
    for (const c of cells) {
      const k = cellKey(c.page, c.row, c.col);
      if (this.unsent.has(k)) continue;
      const cell: StoredCell = { k, ...c, dirty: 0, y: cellYear(c.row, c.col) };
      stored.push(cell);
      if (this.years.has(cell.y)) this.sheet.set(c.page, c.row, c.col, c.value);
    }
    if (stored.length) await putCells(this.db, stored);
    if (cursor !== this.cursor) {
      this.cursor = cursor;
      await setMeta(this.db, "cursor", cursor);
    }
    if (stored.length) this.changed();
  }

  async setLayout(layout: Layout, version: number): Promise<void> {
    this.layout = layout;
    this.layoutVersion = version;
    await setMeta(this.db, "layout", { version, data: layout });
    this.changed();
  }

  async setUser(user: User): Promise<void> {
    this.user = user;
    await setMeta(this.db, "user", user);
    this.changed();
  }

  /** Signing out on a shared computer removes the notes from it. */
  async forget(): Promise<void> {
    await clearAll(this.db);
    location.reload();
  }
}
