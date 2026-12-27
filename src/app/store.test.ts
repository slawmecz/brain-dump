import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { cellKey, Store } from "./store";

const jan = new Date(2027, 0, 5);
let n = 0;
const fresh = () => `test-${++n}`;

/** Changes a note the way a person does: back over what differs, then on, key by key. */
function retype(store: Store, from: string, to: string, at: number): number {
  let text = from;
  while (!to.startsWith(text)) store.set("notes", "a1", "text", (text = text.slice(0, -1)), at++);
  while (text !== to) store.set("notes", "a1", "text", (text = to.slice(0, text.length + 1)), at++);
  return at;
}

const unsent = (store: Store) => store.unsentCells().map((edit) => edit.value);

describe("local store", () => {
  it("keeps typed values after a restart until the server confirms them", async () => {
    const name = fresh();
    const store = await Store.open(name, jan);
    let changes = 0;
    store.subscribe(() => changes++);
    store.set("log", "2027-01-05", "hours", "3", 1000);
    expect(changes).toBe(1);

    const again = await Store.open(name, jan);
    expect(again.sheet.get("log", "2027-01-05", "hours")).toBe("3");
    const unsent = again.unsentCells();
    expect(unsent.map((c) => [c.value, c.at])).toEqual([["3", 1000]]);

    await again.confirm(unsent);
    expect(again.unsentCells()).toEqual([]);
    const third = await Store.open(name, jan);
    expect(third.unsentCells()).toEqual([]);
    expect(third.sheet.get("log", "2027-01-05", "hours")).toBe("3");
  });

  it("says so when this device can't save a note, until the server has it", async () => {
    const store = await Store.open(fresh(), jan);
    // A browser that can't write to its storage any more.
    (store as unknown as { db: IDBDatabase }).db.close();

    store.set("log", "2027-01-05", "hours", "3", 1000);

    expect(store.notSaved).toBe(true);
    expect(store.sheet.get("log", "2027-01-05", "hours")).toBe("3");
    expect(unsent(store)).toEqual(["3"]);
    await store.confirm(store.unsentCells()).catch(() => null);
    expect(store.notSaved).toBe(false);
  });

  it("keeps an edit made while it was being sent", async () => {
    const store = await Store.open(fresh(), jan);
    store.set("notes", "a1", "text", "Kup", 1000);
    const sent = store.unsentCells();
    store.set("notes", "a1", "text", "Kup mleko", 1100);
    await store.confirm(sent);
    expect(store.unsentCells().map((c) => c.value)).toEqual(["Kup mleko"]);
  });

  it("keeps an unsent edit until the server has compared it", async () => {
    const store = await Store.open(fresh(), jan);
    store.set("log", "2027-01-05", "hours", "5", 2000);
    const cell = { page: "log", row: "2027-01-05", col: "hours" };

    await store.receive([{ ...cell, value: "6", at: 2500 }], 7);
    expect(store.sheet.get("log", "2027-01-05", "hours")).toBe("5");
    expect(store.unsentCells()).toHaveLength(1);
    expect(store.cursor).toBe(7);

    // Sent; the server answers with the value that won.
    await store.confirm(store.unsentCells());
    await store.receive([{ ...cell, value: "6", at: 2500 }], 9);
    expect(store.sheet.get("log", "2027-01-05", "hours")).toBe("6");
    expect(store.unsentCells()).toEqual([]);
  });

  it("loads older years only when a page asks for them", async () => {
    const name = fresh();
    const first = await Store.open(name, jan);
    first.set("log", "2020-03-01", "hours", "2", 1000);
    await first.receive([{ page: "log", row: "2019-03-01", col: "hours", value: "1", at: 1 }], 1);
    expect(first.sheet.get("log", "2019-03-01", "hours")).toBe("");

    const store = await Store.open(name, jan);
    expect(store.sheet.get("log", "2020-03-01", "hours")).toBe("");
    await store.loadYears(["2019", "2020"]);
    expect(store.sheet.get("log", "2020-03-01", "hours")).toBe("2");
    expect(store.sheet.get("log", "2019-03-01", "hours")).toBe("1");
  });

  it("remembers the layout, the user and the sync position", async () => {
    const name = fresh();
    const store = await Store.open(name, jan);
    const layout = { v: 1 as const, lang: "pl" as const, fontSize: 24, pages: [] };
    await store.setLayout(layout, 3);
    await store.setUser({ id: 1, email: "anna@example.com", name: "Anna", ai: true });
    await store.receive([], 42);

    const again = await Store.open(name, jan);
    expect(again.layout).toEqual(layout);
    expect(again.layoutVersion).toBe(3);
    expect(again.user?.name).toBe("Anna");
    expect(again.cursor).toBe(42);
  });

  it("keeps a note typed over before it was sent, and sends both", async () => {
    const name = fresh();
    const store = await Store.open(name, jan);
    store.set("notes", "a1", "text", "Dentysta 12 marca, zabrać wyniki", 1000);
    store.set("notes", "a1", "text", "x", 2000);
    expect(unsent(store)).toEqual(["Dentysta 12 marca, zabrać wyniki", "x"]);

    const again = await Store.open(name, jan);
    expect(unsent(again)).toEqual(["Dentysta 12 marca, zabrać wyniki", "x"]);
    expect(again.sheet.get("notes", "a1", "text")).toBe("x");
  });

  it("keeps typing on as one edit", async () => {
    const store = await Store.open(fresh(), jan);
    retype(store, "", "Zadzwonić do Bena w sprawie auta", 1000);
    expect(unsent(store)).toEqual(["Zadzwonić do Bena w sprawie auta"]);
  });

  it("keeps one earlier version when a typo is fixed, not one per key", async () => {
    const store = await Store.open(fresh(), jan);
    const at = retype(store, "", "Dentysta o 9", 1000);
    retype(store, "Dentysta o 9", "Dentysta o 10", at);
    expect(unsent(store)).toEqual(["Dentysta o 9", "Dentysta o 10"]);
  });

  it("starts a new edit after the server has the last one", async () => {
    const store = await Store.open(fresh(), jan);
    store.set("notes", "a1", "text", "Kup", 1000);
    await store.confirm(store.unsentCells());
    store.set("notes", "a1", "text", "Kup mleko", 2000);
    expect(store.unsentCells().map((e) => [e.value, e.at])).toEqual([["Kup mleko", 2000]]);
  });

  it("opens a database of the previous version with its unsent values", async () => {
    const name = fresh();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        const cells = req.result.createObjectStore("cells", { keyPath: "k" });
        cells.createIndex("y", "y");
        cells.createIndex("dirty", "dirty");
        req.result.createObjectStore("meta");
        for (const [row, value, dirty] of [
          ["2027-01-04", "3", 0],
          ["2027-01-05", "4", 1],
        ] as const) {
          const k = cellKey("log", row, "hours");
          cells.put({ k, page: "log", row, col: "hours", value, at: 1000, dirty, y: "2027" });
        }
      };
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error);
    });

    const store = await Store.open(name, jan);
    expect(store.sheet.get("log", "2027-01-04", "hours")).toBe("3");
    expect(store.sheet.get("log", "2027-01-05", "hours")).toBe("4");
    expect(store.unsentCells().map((e) => [e.row, e.value])).toEqual([["2027-01-05", "4"]]);
  });
});
