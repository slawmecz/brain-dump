import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { Store } from "./store";

const jan = new Date(2027, 0, 5);
let n = 0;
const fresh = () => `test-${++n}`;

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
});
