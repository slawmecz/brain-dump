/**
 * The browser copy of the notes, kept in IndexedDB: the current value of every cell, every edit
 * typed on this device (also after it was sent), and a few settings.
 */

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
  /** 0 until the server has it. */
  sent: 0 | 1;
}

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

export function openDb(name = "brain-dump"): Promise<IDBDatabase> {
  const req = indexedDB.open(name, 2);
  req.onupgradeneeded = (event) => {
    const db = req.result;
    if (event.oldVersion < 1) {
      db.createObjectStore("cells", { keyPath: "k" }).createIndex("y", "y");
      db.createObjectStore("meta");
    }
    if (event.oldVersion < 2) {
      const edits = db.createObjectStore("edits", { keyPath: "n" });
      edits.createIndex("sent", "sent");
      // Version 1 kept one unsent value per cell, marked dirty: those become edits.
      if (event.oldVersion === 1) {
        const cells = req.transaction!.objectStore("cells");
        const dirty = cells.index("dirty").getAll(1);
        dirty.onsuccess = () => {
          for (const { k, page, row, col, value, at } of dirty.result as StoredCell[]) {
            edits.put({ n: editId(at), k, page, row, col, value, at, sent: 0 } satisfies Edit);
          }
          cells.deleteIndex("dirty");
        };
      }
    }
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

export async function cellsOfYear(db: IDBDatabase, year: string): Promise<StoredCell[]> {
  return done(db.transaction("cells").objectStore("cells").index("y").getAll(year));
}

/** Edits the server does not have yet, oldest first. */
export function unsentEdits(db: IDBDatabase): Promise<Edit[]> {
  return done(db.transaction("edits").objectStore("edits").index("sent").getAll(0));
}

export function getCells(db: IDBDatabase, keys: string[]): Promise<(StoredCell | undefined)[]> {
  const store = db.transaction("cells").objectStore("cells");
  return Promise.all(keys.map((k) => done<StoredCell | undefined>(store.get(k))));
}

export function putCells(db: IDBDatabase, cells: StoredCell[]): Promise<void> {
  const tx = db.transaction("cells", "readwrite");
  const store = tx.objectStore("cells");
  for (const cell of cells) store.put(cell);
  return finished(tx);
}

/** A typed value and its edit, saved together and flushed to disk before this resolves. */
export function saveEdit(db: IDBDatabase, cell: StoredCell, edit: Edit): Promise<void> {
  const tx = db.transaction(["cells", "edits"], "readwrite", { durability: "strict" });
  tx.objectStore("cells").put(cell);
  tx.objectStore("edits").put({ ...edit });
  return finished(tx);
}

export function putEdits(db: IDBDatabase, edits: Edit[]): Promise<void> {
  const tx = db.transaction("edits", "readwrite", { durability: "strict" });
  const store = tx.objectStore("edits");
  for (const edit of edits) store.put({ ...edit });
  return finished(tx);
}

export function clearAll(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(["cells", "edits", "meta"], "readwrite");
  tx.objectStore("cells").clear();
  tx.objectStore("edits").clear();
  tx.objectStore("meta").clear();
  return finished(tx);
}
