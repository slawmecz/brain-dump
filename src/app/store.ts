import type { Layout } from "../core/layout";
import { cellYear, NOTE_LIMIT, Sheet, VERSION_GAP, wellFormed } from "../core/sheet";
import { isStarterCell } from "../core/starters";
import { showAccount } from "./api";
import {
  allCells,
  allEdits,
  cellsOfYear,
  dbName,
  editId,
  getMeta,
  openDb,
  otherDbs,
  putReceived,
  markSent,
  putEdits,
  restartSync,
  saveEdit,
  setMeta,
  sendableCount,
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
  /** The server's change number (see StoredCell.seq); an older server sends none. */
  seq?: number;
}

export const cellKey = (page: string, row: string, col: string) =>
  `${page}\u001f${row}\u001f${col}`;

/** The characters of `old` that are gone from `now`: what lies between their common ends. */
function takenOut(old: string, now: string): number {
  const most = Math.min(old.length, now.length);
  let start = 0;
  while (start < most && old[start] === now[start]) start++;
  let end = 0;
  while (end < most - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  return old.length - start - end;
}

/**
 * Typos fixed while typing are not kept: an edit may lose this many characters in all, and
 * only within FIX_GAP of the last key. Each kept typo would be one more copy of the whole
 * note in the history, which for a page of text is a page each.
 */
const SMALL_FIX = 20;
const FIX_GAP = 30_000;

const ACCOUNT = "account";

/** The account whose notes this device opens at start, or null before the first sign-in. */
export function lastAccount(): number | null {
  try {
    const id = Number(localStorage.getItem(ACCOUNT));
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

/** Makes `user` the account this device opens, in a database of its own. */
export async function switchAccount(user: User): Promise<void> {
  const db = await openDb(dbName(user.id));
  try {
    await setMeta(db, "user", user);
  } finally {
    db.close();
  }
  localStorage.setItem(ACCOUNT, String(user.id));
}

/** After signing out this device opens no account at start. The notes stay in its database. */
export function forgetAccount(): void {
  localStorage.removeItem(ACCOUNT);
}

/** The notes in memory, saved to IndexedDB on every change and sent to the server by the syncer. */
export class Store {
  readonly sheet = new Sheet();
  layout: Layout | null = null;
  layoutVersion = 0;
  user: User | null = null;
  cursor = 0;
  /** The server's database as of the last sync; null before the first one. */
  epoch: string | null = null;
  /**
   * Since the database was put back, this device's layout may be one the server lost: it is
   * offered once before the device takes another from the server, even when a tab closes first.
   */
  offerLayout = false;
  /** This device failed to save a note: it is only in memory until the server has it. */
  notSaved = false;
  /** Called after each local edit, so the syncer can send it. */
  onEdit: (() => void) | null = null;
  /** Edits the server has not confirmed, oldest first, by their id. */
  private outbox = new Map<string, Edit>();
  /** The last two edits of each cell typed in this tab: the only ones it may still change. */
  private mine = new Map<string, Edit[]>();
  /** When the value on screen was typed, for every cell set since its year was loaded. */
  private shown = new Map<string, number>();
  private years = new Set<string>();
  private listeners = new Set<() => void>();

  private constructor(private db: IDBDatabase) {}

  static async open(name: string, now = new Date()): Promise<Store> {
    const store = new Store(await openDb(name));
    const [layout, user, cursor, epoch, offerLayout] = await Promise.all([
      getMeta<{ version: number; data: Layout }>(store.db, "layout"),
      getMeta<User>(store.db, "user"),
      getMeta<number>(store.db, "cursor"),
      getMeta<string>(store.db, "epoch"),
      getMeta<boolean>(store.db, "offerLayout"),
    ]);
    store.layout = layout?.data ?? null;
    store.layoutVersion = layout?.version ?? 0;
    store.user = user ?? null;
    if (user) showAccount(user.id);
    store.cursor = cursor ?? 0;
    store.epoch = epoch ?? null;
    store.offerLayout = offerLayout ?? false;
    for (const edit of await unsentEdits(store.db)) store.outbox.set(edit.n, edit);
    const year = now.getFullYear();
    // The next year too: a device or Clockify in a time zone ahead may have written in it.
    await store.loadYears(["", String(year + 1), String(year), String(year - 1)]);
    return store;
  }

  /**
   * Other accounts that signed in on this device and have notes here that the server lacks.
   * Those go out only when that account signs in here again, so whoever is here now is told.
   */
  async othersWaiting(): Promise<{ email: string; count: number }[]> {
    const found: { email: string; count: number }[] = [];
    for (const name of await otherDbs(this.db.name)) {
      const db = await openDb(name);
      try {
        const [count, user] = await Promise.all([sendableCount(db), getMeta<User>(db, "user")]);
        if (count && user) found.push({ email: user.email, count });
      } finally {
        db.close();
      }
    }
    return found;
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
    // What this device typed last, while it waits: another tab, which knew nothing of it, may
    // have stored an older value from the server over it. Its next sync settles which one won.
    const waiting = new Map<string, Edit>();
    for (const edit of this.outbox.values()) {
      if (edit.at >= (waiting.get(edit.k)?.at ?? -Infinity)) waiting.set(edit.k, edit);
    }
    for (const stored of found.flat()) {
      // Typed or received while the year was loading: newer than what was read from disk.
      if (this.shown.has(stored.k)) continue;
      const cell = waiting.get(stored.k) ?? stored;
      this.sheet.set(cell.page, cell.row, cell.col, cell.value);
      this.shown.set(cell.k, cell.at);
    }
    this.changed();
  }

  /**
   * Something the user typed. It is stamped later than the value it replaces, even when this
   * device's clock is behind, so an edit made while looking at a value always wins over it.
   */
  set(page: string, row: string, col: string, typed: string, now = Date.now()): void {
    const value = wellFormed(typed);
    if (this.sheet.get(page, row, col) === value) return;
    const k = cellKey(page, row, col);
    const at = Math.max(now, (this.shown.get(k) ?? 0) + 1);
    this.sheet.set(page, row, col, value);
    this.shown.set(k, at);
    const cell: StoredCell = { k, page, row, col, value, at, y: cellYear(row, col) };
    const edit = this.record(cell, now);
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
   * text is still in the new value or in the edit before it. So does a typo fixed while typing
   * (see SMALL_FIX). Anything else, such as a note typed over before the server had it, a
   * deletion after a pause, or a pause of more than VERSION_GAP, starts a new edit, so the
   * text before it stays too.
   */
  private record(cell: StoredCell, now: number): Edit {
    const edits = this.mine.get(cell.k) ?? [];
    const last = edits.at(-1);
    // By this device's clock: a stamp may run ahead of it, a millisecond after the one before.
    const pause = last ? Math.abs(now - (last.typed ?? last.at)) : Infinity;
    if (last && !last.sent && pause < VERSION_GAP) {
      // Typed on: the new value is the last one with text put in at one place.
      const kept = takenOut(last.value, cell.value) === 0 || !!last.cut;
      const fixed = kept ? 0 : takenOut(last.value, cell.value);
      const typo = pause < FIX_GAP && (last.fixed ?? 0) + fixed <= SMALL_FIX;
      if (kept || typo) {
        if (takenOut(cell.value, last.value) > 0) delete last.cut;
        last.value = cell.value;
        last.at = cell.at;
        last.typed = now;
        if (fixed) last.fixed = (last.fixed ?? 0) + fixed;
        return last;
      }
    }
    const { k, page, row, col, value, at } = cell;
    const edit: Edit = { n: editId(at), k, page, row, col, value, at, sent: 0, typed: now };
    if (last && takenOut(value, last.value) === 0) edit.cut = true;
    this.mine.set(k, [...edits.slice(-1), edit]);
    this.hold(k);
    this.outbox.set(edit.n, edit);
    return edit;
  }

  /**
   * A note too long for the server is never sent. Once the cell holds a newer value, that note
   * stops waiting and stays in this device's history, so the cell can sync again.
   */
  private hold(k: string) {
    const held: Edit[] = [];
    for (const edit of this.outbox.values()) {
      if (edit.k !== k || edit.value.length <= NOTE_LIMIT) continue;
      edit.sent = 2;
      this.outbox.delete(edit.n);
      held.push(edit);
    }
    if (held.length) putEdits(this.db, held).catch(() => this.saveFailed());
  }

  /**
   * Everything this device has of the account: every stored cell of every year, and every edit
   * typed here. An edit the disk refused is only in memory, and newer than what the disk has.
   */
  async everything(): Promise<{ cells: StoredCell[]; log: Edit[] }> {
    const [stored, log] = await Promise.all([allCells(this.db), allEdits(this.db)]);
    const cells = new Map(stored.map((cell) => [cell.k, cell]));
    const edits = new Map(log.map((edit) => [edit.n, edit]));
    for (const edit of this.outbox.values()) {
      edits.set(edit.n, { ...edit });
      if ((cells.get(edit.k)?.at ?? -Infinity) <= edit.at) {
        const { k, page, row, col, value, at } = edit;
        cells.set(k, { k, page, row, col, value, at, y: cellYear(row, col) });
      }
    }
    const byId = (a: Edit, b: Edit) => (a.n < b.n ? -1 : a.n > b.n ? 1 : 0);
    return { cells: [...cells.values()], log: [...edits.values()].sort(byId) };
  }

  /**
   * Whether the notebook holds notes besides the rows a new paper calendar starts with. The tabs
   * in memory tell at once in a notebook in use; one that looks empty is read whole from disk.
   */
  async holdsNotes(): Promise<boolean> {
    for (const page of this.layout?.pages ?? []) {
      for (const [row, cells] of this.sheet.rows(page.id)) {
        for (const [col, value] of cells) if (!isStarterCell(page.id, row, col, value)) return true;
      }
    }
    const { cells } = await this.everything();
    return cells.some((c) => c.value !== "" && !isStarterCell(c.page, c.row, c.col, c.value));
  }

  /** How many edits wait to be sent, and the time of the oldest; null when none do. */
  waiting(): { count: number; since: number } | null {
    let since = Infinity;
    for (const edit of this.outbox.values()) since = Math.min(since, edit.at);
    return this.outbox.size ? { count: this.outbox.size, since } : null;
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
    if (!confirmed.length) return;
    // Another tab typed on in one of them: this tab sends that text too, and shows it unless
    // something typed later is on the screen.
    for (const edit of await markSent(this.db, confirmed)) {
      this.outbox.set(edit.n, edit);
      if (this.years.has(cellYear(edit.row, edit.col)) && !this.showsLater(edit)) {
        this.sheet.set(edit.page, edit.row, edit.col, edit.value);
        this.shown.set(edit.k, edit.at);
      }
      this.changed();
    }
  }

  /**
   * Whether the screen shows a text later than `edit`, which another tab typed. When this tab
   * typed the one shown, the times of the last keys tell, both by this device's clock: stamps
   * can't, as on a clock that is behind they count up from the server's value (see set).
   */
  private showsLater(edit: Edit): boolean {
    const own = this.mine.get(edit.k)?.at(-1);
    const onScreen = own && this.sheet.get(own.page, own.row, own.col) === own.value;
    if (onScreen && own.typed !== undefined && edit.typed !== undefined) {
      return own.typed > edit.typed;
    }
    return (this.shown.get(edit.k) ?? 0) > edit.at;
  }

  /**
   * Values from the server (other devices, the assistant). An edit here that is not sent yet
   * stays: the server compares the two when it gets it and sends back the one that won. So does
   * a later answer that another tab took in. Without a cursor (the answer to what was sent as
   * the page closed) the position stays as it is. `sent`: the edits the answered request carried.
   */
  async receive(cells: CellValue[], cursor?: number, sent: Edit[] = []): Promise<void> {
    // A year later than this tab's (it was left open over New Year, or a date ahead) is loaded
    // first, so what comes in shows and is never typed over unseen. Older years wait on disk.
    const newest = Math.max(...[...this.years].map(Number));
    const ahead = new Set(cells.map((c) => cellYear(c.row, c.col)).filter((y) => +y > newest));
    if (ahead.size) await this.loadYears([...ahead]);
    const waiting = new Set([...this.outbox.values()].map((edit) => edit.k));
    const fresh = cells
      .map((c): StoredCell => ({
        k: cellKey(c.page, c.row, c.col),
        ...c,
        y: cellYear(c.row, c.col),
      }))
      .filter((cell) => !waiting.has(cell.k));
    const held = fresh.length ? await putReceived(this.db, fresh, sent) : [];
    // Typed here while the disk was busy: that stays on the screen.
    const typed = new Set([...this.outbox.values()].map((edit) => edit.k));
    for (const cell of held) {
      if (typed.has(cell.k) || !this.years.has(cell.y)) continue;
      this.sheet.set(cell.page, cell.row, cell.col, cell.value);
      this.shown.set(cell.k, cell.at);
    }
    if (cursor !== undefined && cursor !== this.cursor) {
      this.cursor = cursor;
      await setMeta(this.db, "cursor", cursor);
    }
    if (held.length) this.changed();
  }

  async setEpoch(epoch: string): Promise<void> {
    this.epoch = epoch;
    await setMeta(this.db, "epoch", epoch);
  }

  /**
   * The server was restored from a backup and may have lost notes this device has: every stored
   * value goes to it again, and the sync starts from the beginning. Values that are older than
   * the server's lose there, as any older edit does, and nothing is changed here until it says so.
   */
  async startOver(epoch: string): Promise<void> {
    const waiting = new Set([...this.outbox.values()].map((edit) => edit.k));
    const again: Edit[] = (await allCells(this.db))
      .filter((cell) => !waiting.has(cell.k))
      .map(({ k, page, row, col, value, at }) => ({
        n: editId(at),
        k,
        page,
        row,
        col,
        value,
        at,
        sent: 0,
        resent: 1,
      }));
    await restartSync(this.db, again, epoch, this.layout !== null);
    for (const edit of again) this.outbox.set(edit.n, edit);
    this.epoch = epoch;
    this.cursor = 0;
    this.offerLayout = this.layout !== null;
  }

  async layoutOffered(): Promise<void> {
    this.offerLayout = false;
    await setMeta(this.db, "offerLayout", false);
  }

  async setLayout(layout: Layout, version: number): Promise<void> {
    this.layout = layout;
    this.layoutVersion = version;
    await setMeta(this.db, "layout", { version, data: layout });
    this.changed();
  }

  async setUser(user: User): Promise<void> {
    this.user = user;
    showAccount(user.id);
    await setMeta(this.db, "user", user);
    this.changed();
  }
}
