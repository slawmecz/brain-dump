/**
 * The browser copy of one account's notes, kept in IndexedDB: the current value of every cell,
 * every edit typed on this device (also after it was sent), and a few settings. Nothing here
 * ever deletes: each account has its own database, so another person signing in on the same
 * computer leaves these notes as they are.
 */

import { NOTE_LIMIT } from "../core/sheet";

export interface StoredCell {
  k: string;
  page: string;
  row: string;
  col: string;
  value: string;
  /** When the value was typed (ms); the later edit wins when two devices disagree. */
  at: number;
  /** Year of the cell ("" for undated rows), so old years load only when opened. */
  y: string;
  /**
   * The server's change number of this value, or for a value typed here, of the one it
   * replaced: of two answers about a cell, the one with the higher number is the later. None
   * until the server sent one, and none after the server was put back.
   */
  seq?: number;
}

/** An edit typed on this device. It stays after the server has it: the device's own history. */
export interface Edit {
  /** Sorts by time; the random end keeps two tabs from ever choosing the same one. */
  n: string;
  k: string;
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
  /** 0 until the server has it, then 1; 2 when it is too long for the server and stays here. */
  sent: 0 | 1 | 2;
  /** Characters of typos fixed while typing that are in no edit (see SMALL_FIX in store.ts). */
  fixed?: number;
  /**
   * Made by taking text out of the edit before it, and changed since only by taking more out,
   * so all its text is in that edit.
   */
  cut?: true;
  /** When it was last typed by this device's clock, which measures pauses (see Store.set). */
  typed?: number;
  /**
   * A value sent again after the server was restored from a backup. Its time came from the
   * server, so the server must not correct it for this device's clock.
   */
  resent?: 1;
}

export const dbName = (account: number) => `brain-dump-${account}`;

export const editId = (at: number) =>
  at.toString(36).padStart(9, "0") + Math.random().toString(36).slice(2, 8).padEnd(6, "0");

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });

export function openDb(name: string): Promise<IDBDatabase> {
  const req = indexedDB.open(name, 1);
  req.onupgradeneeded = () => {
    const db = req.result;
    db.createObjectStore("cells", { keyPath: "k" }).createIndex("y", "y");
    db.createObjectStore("edits", { keyPath: "n" }).createIndex("sent", "sent");
    db.createObjectStore("meta");
  };
  return done(req);
}

export function getMeta<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return done(db.transaction("meta").objectStore("meta").get(key));
}

export function setMeta(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  const tx = db.transaction("meta", "readwrite");
  tx.objectStore("meta").put(value, key);
  return finished(tx);
}

export function cellsOfYear(db: IDBDatabase, year: string): Promise<StoredCell[]> {
  return done(db.transaction("cells").objectStore("cells").index("y").getAll(year));
}

export function allCells(db: IDBDatabase): Promise<StoredCell[]> {
  return done(db.transaction("cells").objectStore("cells").getAll());
}

/** Every edit typed on this device, sent or not, oldest first. */
export function allEdits(db: IDBDatabase): Promise<Edit[]> {
  return done(db.transaction("edits").objectStore("edits").getAll());
}

/** Edits the server does not have yet, oldest first. */
export function unsentEdits(db: IDBDatabase): Promise<Edit[]> {
  return done(db.transaction("edits").objectStore("edits").index("sent").getAll(0));
}

/** Edits that wait for the server and can go to it: a note too long for it never does. */
export async function sendableCount(db: IDBDatabase): Promise<number> {
  const waiting = await done<Edit[]>(
    db.transaction("edits").objectStore("edits").index("sent").getAll(0),
  );
  return waiting.filter((edit) => edit.value.length <= NOTE_LIMIT).length;
}

/** The databases of the other accounts that signed in on this device (none where unknown). */
export async function otherDbs(own: string): Promise<string[]> {
  if (!("databases" in indexedDB)) return [];
  return (await indexedDB.databases())
    .map(({ name }) => name ?? "")
    .filter((name) => /^brain-dump-\d+$/.test(name) && name !== own);
}

/** A typed value and its edit, saved together and flushed to disk before this resolves. */
export function saveEdit(db: IDBDatabase, cell: StoredCell, edit: Edit): Promise<void> {
  const tx = db.transaction(["cells", "edits"], "readwrite", { durability: "strict" });
  const cells = tx.objectStore("cells");
  const read = cells.get(cell.k);
  read.onsuccess = () => {
    const seq = (read.result as StoredCell | undefined)?.seq;
    cells.put(seq === undefined ? cell : { ...cell, seq });
  };
  tx.objectStore("edits").put({ ...edit });
  return finished(tx);
}

/**
 * Stores values from the server, but not over a later one by the change number: another tab
 * may have taken in a later answer meanwhile. Gives back each cell as the disk holds it
 * afterwards, the value stored or the one kept. `sent` are the edits of the request answered.
 */
export function putReceived(
  db: IDBDatabase,
  cells: StoredCell[],
  sent: Edit[] = [],
): Promise<StoredCell[]> {
  const tx = db.transaction("cells", "readwrite");
  const stored = tx.objectStore("cells");
  const held: StoredCell[] = [];
  const carried = new Map(sent.map((edit) => [edit.k, edit]));
  for (const cell of cells) {
    const read = stored.get(cell.k);
    read.onsuccess = () => {
      const kept = read.result as StoredCell | undefined;
      // A text typed keeps the number of the value it replaced. When the disk still holds the
      // text this request carried, the answer is about it: also one that the replaced value won.
      const edit = carried.get(cell.k);
      const answered = !!edit && kept?.value === edit.value && kept.at === edit.at;
      const later =
        kept?.seq !== undefined &&
        cell.seq !== undefined &&
        (answered ? kept.seq > cell.seq : kept.seq >= cell.seq);
      if (!later) stored.put(cell);
      held.push(later ? kept : cell);
    };
  }
  return finished(tx).then(() => held);
}

export function putEdits(db: IDBDatabase, edits: Edit[]): Promise<void> {
  const tx = db.transaction("edits", "readwrite", { durability: "strict" });
  const store = tx.objectStore("edits");
  for (const edit of edits) store.put({ ...edit });
  return finished(tx);
}

/**
 * Marks edits as on the server, unless the disk holds a later text of one: another tab of the
 * app typed on in it since, and that text has yet to go out. Gives back those edits, as the
 * disk holds them. An earlier text there is one the disk failed to save over.
 */
export function markSent(db: IDBDatabase, edits: Edit[]): Promise<Edit[]> {
  const tx = db.transaction("edits", "readwrite", { durability: "strict" });
  const store = tx.objectStore("edits");
  const typedOn: Edit[] = [];
  for (const edit of edits) {
    const read = store.get(edit.n);
    read.onsuccess = () => {
      const kept = read.result as Edit | undefined;
      if (!kept || kept.at <= edit.at) store.put({ ...edit });
      else if (kept.sent === 0) typedOn.push(kept);
    };
  }
  return finished(tx).then(() => typedOn);
}

/**
 * After a restore of the server: the edits that send everything again, the new epoch and a sync
 * from the start, in one transaction, so a closed tab can't leave half of it done.
 */
export function restartSync(
  db: IDBDatabase,
  edits: Edit[],
  epoch: string,
  offerLayout: boolean,
): Promise<void> {
  const tx = db.transaction(["edits", "meta", "cells"], "readwrite", { durability: "strict" });
  const store = tx.objectStore("edits");
  for (const edit of edits) store.put({ ...edit });
  tx.objectStore("meta").put(epoch, "epoch");
  tx.objectStore("meta").put(0, "cursor");
  tx.objectStore("meta").put(offerLayout, "offerLayout");
  // The change numbers of the database before it was put back say nothing about the one now.
  const cells = tx.objectStore("cells").openCursor();
  cells.onsuccess = () => {
    const found = cells.result;
    if (!found) return;
    const { seq, ...cell } = found.value as StoredCell;
    if (seq !== undefined) found.update(cell);
    found.continue();
  };
  return finished(tx);
}
