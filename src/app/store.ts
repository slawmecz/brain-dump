import type { Layout } from "../core/layout";
import { cellYear, Sheet } from "../core/sheet";
import {
  cellsOfYear,
  clearAll,
  editId,
  getMeta,
  openDb,
  putCells,
  putEdits,
  saveEdit,
  setMeta,
  unsentEdits,
  type Edit,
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

/** True when every character of `part` is in `whole`, in the same order. */
function within(part: string, whole: string): boolean {
  let i = 0;
  for (let j = 0; j < whole.length && i < part.length; j++) {
    if (whole[j] === part[i]) i++;
  }
  return i === part.length;
}

/** The notes in memory, saved to IndexedDB on every change and sent to the server by the syncer. */
export class Store {
  readonly sheet = new Sheet();
  layout: Layout | null = null;
  layoutVersion = 0;
  user: User | null = null;
  cursor = 0;
  /** This device failed to save a note: it is only in memory until the server has it. */
  notSaved = false;
  /** Called after each local edit, so the syncer can send it. */
  onEdit: (() => void) | null = null;
  /** Edits the server has not confirmed, oldest first, by their id. */
  private outbox = new Map<string, Edit>();
  /** The last two edits of each cell typed in this tab: the only ones it may still change. */
  private mine = new Map<string, Edit[]>();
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
    for (const edit of await unsentEdits(store.db)) store.outbox.set(edit.n, edit);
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
      y: cellYear(row, col),
    };
    const edit = this.record(cell);
    try {
      saveEdit(this.db, cell, edit).catch(() => this.saveFailed());
    } catch {
      this.saveFailed();
    }
    this.changed();
    this.onEdit?.();
  }

  private saveFailed() {
    this.notSaved = true;
    this.changed();
  }

  /**
   * The edit that keeps a new value. While someone types on, or deletes back over what was
   * already there, the last unsent edit grows with the text: nothing would be lost, because its
   * text is still in the new value or in the edit before it. Anything else, such as a note
   * typed over before the server had it, starts a new edit, so the first text stays too.
   */
  private record(cell: StoredCell): Edit {
    const edits = this.mine.get(cell.k) ?? [];
    const last = edits.at(-1);
    const before = edits.at(-2);
    const kept = (text: string) =>
      within(text, cell.value) || (!!before && within(text, before.value));
    if (last && !last.sent && kept(last.value)) {
      last.value = cell.value;
      last.at = cell.at;
      return last;
    }
    const { k, page, row, col, value, at } = cell;
    const edit: Edit = { n: editId(at), k, page, row, col, value, at, sent: 0 };
    this.mine.set(k, [...edits.slice(-1), edit]);
    this.outbox.set(edit.n, edit);
    return edit;
  }

  /** Copies of the edits to send, oldest first. */
  unsentCells(): Edit[] {
    return [...this.outbox.values()].map((edit) => ({ ...edit }));
  }

  /** The server has these now, unless they were changed again in the meantime. */
  async confirm(sent: Edit[]): Promise<void> {
    const confirmed: Edit[] = [];
    for (const copy of sent) {
      const edit = this.outbox.get(copy.n);
      if (edit && edit.at === copy.at && edit.value === copy.value) {
        edit.sent = 1;
        this.outbox.delete(edit.n);
        confirmed.push(edit);
      }
    }
    // Whatever this device failed to save is on the server now.
    if (this.notSaved && !this.outbox.size) {
      this.notSaved = false;
      this.changed();
    }
    if (confirmed.length) await putEdits(this.db, confirmed);
  }

  /**
   * Values from the server (other devices, the assistant). An edit here that is not sent yet
   * stays: the server compares the two when it gets it and sends back the one that won.
   */
  async receive(cells: CellValue[], cursor: number): Promise<void> {
    const stored: StoredCell[] = [];
    const waiting = new Set([...this.outbox.values()].map((edit) => edit.k));
    for (const c of cells) {
      const k = cellKey(c.page, c.row, c.col);
      if (waiting.has(k)) continue;
      const cell: StoredCell = { k, ...c, y: cellYear(c.row, c.col) };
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
