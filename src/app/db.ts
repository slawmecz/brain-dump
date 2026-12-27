/** The browser copy of the notes: every cell, plus a few settings, kept in IndexedDB. */

export interface StoredCell {
  k: string;
  page: string;
  row: string;
  col: string;
  value: string;
  /** When the value was typed (ms); the later edit wins when two devices disagree. */
  at: number;
  /** 1 until the server has it. */
  dirty: 0 | 1;
  /** Year of the cell ("" for undated rows), so old years load only when opened. */
  y: string;
}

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
  const req = indexedDB.open(name, 1);
  req.onupgradeneeded = () => {
    const db = req.result;
    const cells = db.createObjectStore("cells", { keyPath: "k" });
    cells.createIndex("y", "y");
    cells.createIndex("dirty", "dirty");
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

export async function cellsOfYear(db: IDBDatabase, year: string): Promise<StoredCell[]> {
  return done(db.transaction("cells").objectStore("cells").index("y").getAll(year));
}

export async function dirtyCells(db: IDBDatabase): Promise<StoredCell[]> {
  return done(db.transaction("cells").objectStore("cells").index("dirty").getAll(1));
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

export function clearAll(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(["cells", "meta"], "readwrite");
  tx.objectStore("cells").clear();
  tx.objectStore("meta").clear();
  return finished(tx);
}
