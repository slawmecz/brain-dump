import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { NOTE_LIMIT } from "../core/sheet";
import { paperLayout, paperRows, starterCells } from "../core/starters";
import { dbName } from "./db";
import { forgetAccount, lastAccount, Store, switchAccount } from "./store";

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
const dentist = { page: "log", row: "2027-01-05", col: "note" };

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

  it("opens with next year's notes too, as from a device in a time zone ahead", async () => {
    const name = fresh();
    const evening = new Date(2026, 11, 31, 20);
    const first = await Store.open(name, evening);
    const run = { page: "sport", row: "2027-01-01", col: "run", value: "5 km", at: 1 };
    await first.receive([run], 1);

    const store = await Store.open(name, evening);
    expect(store.sheet.get("sport", "2027-01-01", "run")).toBe("5 km");
  });

  it("shows what comes in for a year that began after it was opened", async () => {
    // Opened on 30 December and still open in January.
    const store = await Store.open(fresh(), new Date(2026, 11, 30));
    const jan2 = Date.UTC(2027, 0, 2, 9);
    await store.receive(
      [
        { page: "thesis", row: "2027-01-02", col: "text", value: "z telefonu", at: jan2 },
        { page: "log", row: "2019-03-01", col: "hours", value: "1", at: 1 },
      ],
      1,
    );
    expect(store.sheet.get("thesis", "2027-01-02", "text")).toBe("z telefonu");
    expect(store.sheet.get("log", "2019-03-01", "hours")).toBe("");

    // Typed over with the clock behind, it is still replaced knowingly: stamped after it.
    store.set("thesis", "2027-01-02", "text", "z laptopa", jan2 - 60_000);
    expect(store.unsentCells().map((c) => c.at)).toEqual([jan2 + 1]);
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

  it("keeps typing on as one edit for ten minutes after the last key, as the server does", async () => {
    const store = await Store.open(fresh(), jan);
    store.set("log", "2027-01-05", "hours", "8", 1000);
    store.set("log", "2027-01-05", "hours", "18", 1000 + 9 * 60_000);
    store.set("log", "2027-01-06", "hours", "8", 1000);
    store.set("log", "2027-01-06", "hours", "18", 1000 + 11 * 60_000);
    expect(unsent(store)).toEqual(["18", "8", "18"]);
  });

  it("keeps every version of a note changed days apart before the server had it", async () => {
    const day = 86_400_000;
    const store = await Store.open(fresh(), jan);
    store.set("notes", "a1", "text", "Spotkanie z Anną i Tomkiem", 1000);
    store.set("notes", "a1", "text", "Spotkanie z Tomkiem", 1000 + day);
    store.set("notes", "a1", "text", "Odwołane", 1000 + 4 * day);
    expect(unsent(store)).toEqual([
      "Spotkanie z Anną i Tomkiem",
      "Spotkanie z Tomkiem",
      "Odwołane",
    ]);
  });

  it("keeps no copy of a typo fixed while typing", async () => {
    const store = await Store.open(fresh(), jan);
    const at = retype(store, "", "Dentysta o 9", 1000);
    retype(store, "Dentysta o 9", "Dentysta o 10", at);
    expect(unsent(store)).toEqual(["Dentysta o 10"]);
  });

  it("keeps a short note typed in place of a long one that holds its letters", async () => {
    const store = await Store.open(fresh(), jan);
    const long = "Ogród: dwa worki ziemi, łopata, nawóz, ekipa w sobotę";
    const typeOver = (text: string, at: number) => {
      for (let i = 1; i <= text.length; i++)
        store.set("notes", "a1", "text", text.slice(0, i), at++);
    };
    store.set("notes", "a1", "text", long, 1000);
    await store.confirm(store.unsentCells());

    // All of it replaced, and five minutes later replaced again, with no connection.
    typeOver("Odwołane", 2000);
    typeOver("Inny plan", 302_000);
    expect(unsent(store)).toEqual(["Odwołane", "Inny plan"]);

    // A long text pasted over a short note that is not sent yet.
    typeOver("Odwołane", 602_000);
    store.set("notes", "a1", "text", long, 902_000);
    expect(unsent(store)).toEqual(["Odwołane", "Inny plan", "Odwołane", long]);
  });

  it("measures a pause by this computer's clock, also when it is behind the server's", async () => {
    const store = await Store.open(fresh(), jan);
    const server = Date.UTC(2027, 0, 5, 12);
    const behind = 6 * 3_600_000;
    // Values that came back from the server carry its time, six hours ahead of this clock.
    await store.receive(
      [
        { page: "log", row: "2027-01-05", col: "note", value: "", at: server - 60_000 },
        { page: "log", row: "2027-01-05", col: "hours", value: "", at: server - 60_000 },
      ],
      1,
    );
    // Typed four hours apart, so stamped a millisecond apart, after the server's time.
    store.set("log", "2027-01-05", "note", "Dentysta 9:00", server - behind);
    store.set("log", "2027-01-05", "note", "Odwołane", server + 4 * 3_600_000 - behind);
    store.set("log", "2027-01-05", "hours", "8", server - behind);
    store.set("log", "2027-01-05", "hours", "18", server + 4 * 3_600_000 - behind);
    expect(unsent(store)).toEqual(["Dentysta 9:00", "Odwołane", "8", "18"]);
  });

  it("keeps half of an emoji as one replacement sign, as the server does", async () => {
    const store = await Store.open(fresh(), jan);
    store.set("log", "2027-01-05", "note", "a\uD83Db 🙂", 1000);
    expect(store.sheet.get("log", "2027-01-05", "note")).toBe("a\uFFFDb 🙂");
    expect(unsent(store)).toEqual(["a\uFFFDb 🙂"]);
  });

  it("keeps the text from before a change made after a pause", async () => {
    const store = await Store.open(fresh(), jan);
    const at = retype(store, "", "Dentysta o 9", 1000);
    retype(store, "Dentysta o 9", "Dentysta o 10", at + 31_000);
    expect(unsent(store)).toEqual(["Dentysta o 9", "Dentysta o 10"]);
  });

  it("keeps the text from before a deletion bigger than a typo", async () => {
    const store = await Store.open(fresh(), jan);
    const at = retype(store, "", "Zadzwonić do Bena w sprawie auta", 1000);
    store.set("notes", "a1", "text", "Zadzwonić", at);
    expect(unsent(store)).toEqual(["Zadzwonić do Bena w sprawie auta", "Zadzwonić"]);
  });

  it("loses at most 20 characters to backspace before it keeps the text", async () => {
    const store = await Store.open(fresh(), jan);
    const at = retype(store, "", "Zadzwonić do Bena w sprawie auta", 1000);
    retype(store, "Zadzwonić do Bena w sprawie auta", "", at);
    expect(unsent(store)).toEqual(["Zadzwonić do", ""]);
  });

  it("keeps a page typed with its typos fixed as it went in a few edits, not one per typo", async () => {
    const store = await Store.open(fresh(), jan);
    const sentence = "Dziś policzyłem błędy na nowych scenach. ";
    let page = "";
    let at = 1000;
    for (let i = 0; i < 75; i++) {
      at = retype(store, page, `${page}q`, at);
      at = retype(store, `${page}q`, page + sentence, at);
      page += sentence;
    }
    // 75 typos: one edit holds 20 of them, then the text before the next one is kept.
    expect(unsent(store)).toHaveLength(4);
    expect(unsent(store).at(-1)).toBe(page);
  });

  it("starts a new edit after the server has the last one", async () => {
    const store = await Store.open(fresh(), jan);
    store.set("notes", "a1", "text", "Kup", 1000);
    await store.confirm(store.unsentCells());
    store.set("notes", "a1", "text", "Kup mleko", 2000);
    expect(store.unsentCells().map((e) => [e.value, e.at])).toEqual([["Kup mleko", 2000]]);
  });

  it("stamps an edit later than the value it replaces, even when the clock is behind", async () => {
    const store = await Store.open(fresh(), jan);
    const cell = { page: "log", row: "2027-01-05", col: "note" };
    await store.receive([{ ...cell, value: "Dentysta 9:00", at: 5000 }], 1);

    store.set("log", "2027-01-05", "note", "Dentysta 10:00", 1000);

    expect(store.unsentCells().map((e) => [e.value, e.at])).toEqual([["Dentysta 10:00", 5001]]);
  });

  it("keeps what was typed or received while its year was still loading", async () => {
    const name = fresh();
    const first = await Store.open(name, jan);
    first.set("log", "2019-03-01", "note", "z dysku", 1000);
    first.set("log", "2019-03-02", "note", "z dysku", 1000);
    await first.confirm(first.unsentCells());

    const store = await Store.open(name, jan);
    const loading = store.loadYears(["2019"]);
    store.set("log", "2019-03-01", "note", "wpisane", 2000);
    await store.receive(
      [{ page: "log", row: "2019-03-02", col: "note", value: "z serwera", at: 3000 }],
      1,
    );
    await loading;

    expect(store.sheet.get("log", "2019-03-01", "note")).toBe("wpisane");
    expect(store.sheet.get("log", "2019-03-02", "note")).toBe("z serwera");
  });

  it("sends everything it has again after the server was restored from a backup", async () => {
    const name = fresh();
    const store = await Store.open(name, jan);
    await store.setEpoch("e1");
    await store.receive(
      [
        { page: "log", row: "2027-01-04", col: "note", value: "Dentysta 9:00", at: 5000 },
        { page: "log", row: "2027-01-03", col: "note", value: "", at: 4000 },
        { page: "log", row: "2019-03-01", col: "note", value: "stara notatka", at: 3000 },
      ],
      30,
    );
    store.set("log", "2027-01-05", "note", "Kup mleko", 6000);

    await store.startOver("e2");

    const again = (s: Store) =>
      s
        .unsentCells()
        .map((e) => [e.row, e.value, e.at, e.resent ?? 0])
        .sort();
    const expected = [
      ["2019-03-01", "stara notatka", 3000, 1],
      ["2027-01-03", "", 4000, 1],
      ["2027-01-04", "Dentysta 9:00", 5000, 1],
      ["2027-01-05", "Kup mleko", 6000, 0],
    ];
    expect(again(store)).toEqual(expected);
    expect([store.epoch, store.cursor]).toEqual(["e2", 0]);
    const reopened = await Store.open(name, jan);
    expect(again(reopened)).toEqual(expected);
    expect([reopened.epoch, reopened.cursor]).toEqual(["e2", 0]);
  });

  it("gives every cell of every year and every edit, for a copy of the notes", async () => {
    const name = fresh();
    const first = await Store.open(name, jan);
    first.set("log", "2019-03-02", "hours", "5", 1000);
    first.set("log", "2027-01-05", "hours", "3", 2000);
    await first.confirm(first.unsentCells());
    first.set("log", "2027-01-05", "hours", "4", 3000);

    // Another tab, which has loaded only this year and the last one.
    const { cells, log } = await (await Store.open(name, jan)).everything();

    expect(cells.map((c) => [c.row, c.value]).sort()).toEqual([
      ["2019-03-02", "5"],
      ["2027-01-05", "4"],
    ]);
    expect(log.map((edit) => [edit.value, edit.sent])).toEqual([
      ["5", 1],
      ["3", 1],
      ["4", 0],
    ]);
  });

  it("adds to it what only memory has when the disk refused to save it", async () => {
    const store = await Store.open(fresh(), jan);
    store.set("notes", "a1", "text", "Kup", 1000);
    await store.everything(); // after the save above, which went first
    // A full disk: reading still works, writing does not.
    const db = (store as unknown as { db: IDBDatabase }).db;
    const open = db.transaction.bind(db);
    db.transaction = ((names, mode, options) => {
      if (mode === "readwrite") throw new DOMException("The disk is full", "QuotaExceededError");
      return open(names, mode, options);
    }) as IDBDatabase["transaction"];

    store.set("notes", "a1", "text", "Kup mleko", 2000);

    expect(store.notSaved).toBe(true);
    const { cells, log } = await store.everything();
    expect(cells.map((c) => [c.value, c.at])).toEqual([["Kup mleko", 2000]]);
    expect(log.map((edit) => [edit.value, edit.at])).toEqual([["Kup mleko", 2000]]);
  });

  it("tells a notebook still as it started from one with notes in it", async () => {
    const store = await Store.open(fresh(), jan);
    await store.setLayout(paperLayout("pl"), 1);
    for (const [page, row, col, value] of starterCells(paperRows("pl"))) {
      store.set(page, row, col, value);
    }
    expect(await store.holdsNotes()).toBe(false);

    store.set("events", "cinema", "name", "Kino Muranów");
    expect(await store.holdsNotes()).toBe(true);
    store.set("events", "cinema", "name", "Kino");
    store.set("work", "2027-01-05", "hours", "3");
    expect(await store.holdsNotes()).toBe(true);
    store.set("work", "2027-01-05", "hours", "");
    expect(await store.holdsNotes()).toBe(false);

    // A year that was never opened is still on disk only.
    await store.receive([{ page: "work", row: "2019-03-04", col: "hours", value: "2", at: 5 }], 1);
    expect(store.sheet.get("work", "2019-03-04", "hours")).toBe("");
    expect(await store.holdsNotes()).toBe(true);
  });

  it("counts the edits that wait to be sent and knows when the oldest was made", async () => {
    const store = await Store.open(fresh(), jan);
    expect(store.waiting()).toBeNull();
    store.set("log", "2027-01-06", "hours", "5", 2000);
    store.set("log", "2027-01-05", "hours", "3", 1000);
    expect(store.waiting()).toEqual({ count: 2, since: 1000 });
    await store.confirm(store.unsentCells());
    expect(store.waiting()).toBeNull();
  });

  it("opens no account after signing out, and keeps the account's notes on the device", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
    });
    try {
      const anna = { id: 503, email: "anna@example.com", name: "Anna", ai: false };
      await switchAccount(anna);
      const annas = await Store.open(dbName(lastAccount()!), jan);
      annas.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);

      forgetAccount();

      expect(lastAccount()).toBeNull();
      const again = await Store.open(dbName(503), jan);
      expect(again.user?.email).toBe("anna@example.com");
      expect(unsent(again)).toEqual(["Dentysta 9:00"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("still sends an edit that another tab typed on after this one sent it", async () => {
    const name = fresh();
    const one = await Store.open(name, jan);
    one.set("log", "2027-01-05", "note", "Dentist", 1000);
    const two = await Store.open(name, jan);
    one.set("log", "2027-01-05", "note", "Dentist at 9", 2000);
    await one.everything();
    // The second tab's sync goes first, with the text it loaded; then the first tab is closed.
    await two.confirm(two.unsentCells());
    expect(unsent(await Store.open(name, jan))).toEqual(["Dentist at 9"]);
  });

  it("shows and sends what another tab typed on, once its own older copy is on the server", async () => {
    const name = fresh();
    const one = await Store.open(name, jan);
    one.set("log", "2027-01-05", "note", "Dentist", 1000);
    const two = await Store.open(name, jan);
    one.set("log", "2027-01-05", "note", "Dentist at 9", 2000);
    await one.everything();
    // The second tab's sync, with the text it loaded: the server answers with that text.
    await two.confirm(two.unsentCells());
    await two.receive(
      [{ page: "log", row: "2027-01-05", col: "note", value: "Dentist", at: 1000 }],
      1,
    );

    expect(two.sheet.get("log", "2027-01-05", "note")).toBe("Dentist at 9");
    expect(unsent(two)).toEqual(["Dentist at 9"]);
    expect((await Store.open(name, jan)).sheet.get("log", "2027-01-05", "note")).toBe(
      "Dentist at 9",
    );
  });

  it("keeps a text typed later in this tab on the screen over one another tab typed on", async () => {
    const name = fresh();
    const one = await Store.open(name, jan);
    one.set("log", "2027-01-05", "note", "Dentist", 1000);
    const two = await Store.open(name, jan);
    one.set("log", "2027-01-05", "note", "Dentist at 9", 2000);
    await one.everything();
    two.set("log", "2027-01-05", "note", "Cancelled", 5000);
    await two.everything();

    await two.confirm(two.unsentCells());

    expect(two.sheet.get("log", "2027-01-05", "note")).toBe("Cancelled");
    // It still goes out: the server keeps the later one.
    expect(unsent(two)).toEqual(["Dentist at 9"]);
  });

  it("keeps the text typed last in this tab on the screen, on a clock that is behind", async () => {
    const name = fresh();
    const one = await Store.open(name, jan);
    // The server's stamp is ahead of this device's clock, so every edit counts up from it.
    await one.receive([{ ...dentist, value: "Dentist", at: 100_000, seq: 1 }], 1);
    one.set("log", "2027-01-05", "note", "Dentist at", 50_000);
    await one.everything();
    const two = await Store.open(name, jan);
    one.set("log", "2027-01-05", "note", "Dentist at 9", 50_001);
    one.set("log", "2027-01-05", "note", "Dentist at 9 sharp", 50_002);
    await one.everything();
    two.set("log", "2027-01-05", "note", "Cancelled", 50_010);
    await two.everything();

    await two.confirm(two.unsentCells());

    expect(two.sheet.get("log", "2027-01-05", "note")).toBe("Cancelled");
    // It still goes out: the server keeps the one typed last.
    expect(unsent(two)).toEqual(["Dentist at 9 sharp"]);
  });

  it("keeps its own last text when the disk failed to save it and the server has it", async () => {
    const name = fresh();
    const store = await Store.open(name, jan);
    store.set("notes", "a1", "text", "Kup", 1000);
    await store.everything();
    // The disk refuses one save, then works again.
    const db = (store as unknown as { db: IDBDatabase }).db;
    const open = db.transaction.bind(db);
    db.transaction = ((names, mode, options) => {
      if (mode !== "readwrite") return open(names, mode, options);
      db.transaction = open;
      throw new DOMException("The disk is full", "QuotaExceededError");
    }) as IDBDatabase["transaction"];
    store.set("notes", "a1", "text", "Kup mleko", 2000);
    expect(store.notSaved).toBe(true);

    await store.confirm(store.unsentCells());
    await store.receive(
      [{ page: "notes", row: "a1", col: "text", value: "Kup mleko", at: 2000 }],
      1,
    );

    expect(store.sheet.get("notes", "a1", "text")).toBe("Kup mleko");
    expect(unsent(store)).toEqual([]);
    const again = await Store.open(name, jan);
    expect(again.sheet.get("notes", "a1", "text")).toBe("Kup mleko");
    expect(unsent(again)).toEqual([]);
  });

  it("opens with the text that waits, where a tab that knew nothing of it stored an older one", async () => {
    const name = fresh();
    const two = await Store.open(name, jan);
    const one = await Store.open(name, jan);
    one.set("log", "2027-01-05", "note", "Dentist at 9", 2000);
    await one.everything();
    await two.receive(
      [{ page: "log", row: "2027-01-05", col: "note", value: "Dentist", at: 1000 }],
      1,
    );

    const again = await Store.open(name, jan);
    expect(again.sheet.get("log", "2027-01-05", "note")).toBe("Dentist at 9");
    expect(unsent(again)).toEqual(["Dentist at 9"]);
  });

  it("keeps a later answer that another tab took in over an earlier one taken in late", async () => {
    const name = fresh();
    const one = await Store.open(name, jan);
    const two = await Store.open(name, jan);
    await two.receive([{ ...dentist, value: "old", at: 1000, seq: 1 }], 1);
    two.set("log", "2027-01-05", "note", "new", 2000);
    await two.confirm(two.unsentCells());
    await two.receive([{ ...dentist, value: "new", at: 2000, seq: 2 }], 3);

    // The first tab's answer from before all this, taken in only now.
    await one.receive([{ ...dentist, value: "old", at: 1000, seq: 1 }], 1);

    expect(one.sheet.get("log", "2027-01-05", "note")).toBe("new");
    const again = await Store.open(name, jan);
    expect(again.sheet.get("log", "2027-01-05", "note")).toBe("new");
    expect(unsent(again)).toEqual([]);
  });

  it("keeps on the screen what was typed while an answer was being stored", async () => {
    const store = await Store.open(fresh(), jan);
    const taking = store.receive([{ ...dentist, value: "Dentist", at: 1000, seq: 2 }], 2);
    store.set("log", "2027-01-05", "note", "Cinema", 3000);
    await taking;

    expect(store.sheet.get("log", "2027-01-05", "note")).toBe("Cinema");
    expect(unsent(store)).toEqual(["Cinema"]);
  });

  it("keeps a sent text over a late answer about the value it replaced", async () => {
    const name = fresh();
    const store = await Store.open(name, jan);
    await store.receive([{ ...dentist, value: "old", at: 1000, seq: 4 }], 4);
    store.set("log", "2027-01-05", "note", "new", 2000);
    await store.confirm(store.unsentCells());

    // An answer that left the server before the new text reached it.
    await store.receive([{ ...dentist, value: "old", at: 1000, seq: 4 }]);

    expect(store.sheet.get("log", "2027-01-05", "note")).toBe("new");
    expect((await Store.open(name, jan)).sheet.get("log", "2027-01-05", "note")).toBe("new");
  });

  it("takes the answer that the text it sent lost to the value it replaced", async () => {
    const name = fresh();
    const store = await Store.open(name, jan);
    await store.receive([{ ...dentist, value: "Dentist at 9", at: 1000, seq: 4 }], 4);
    store.set("log", "2027-01-05", "note", "Dentist at 10", 2000);
    const sent = store.unsentCells();
    await store.confirm(sent);

    // The answer to that request: the text was stamped before the value it replaced (the clock
    // was put forward between the key and the sync), so that value stays.
    await store.receive([{ ...dentist, value: "Dentist at 9", at: 1000, seq: 4 }], 4, sent);

    expect(store.sheet.get("log", "2027-01-05", "note")).toBe("Dentist at 9");
    expect((await Store.open(name, jan)).sheet.get("log", "2027-01-05", "note")).toBe(
      "Dentist at 9",
    );
    expect(store.unsentCells()).toEqual([]);
  });

  it("takes in what a server that was put back sends, though its change numbers are lower", async () => {
    const name = fresh();
    const store = await Store.open(name, jan);
    await store.receive([{ ...dentist, value: "Dentist", at: 1000, seq: 90 }], 90);
    await store.startOver("put back");
    await store.confirm(store.unsentCells());

    await store.receive([{ ...dentist, value: "Dentist at 9", at: 3000, seq: 5 }], 5);

    expect(store.sheet.get("log", "2027-01-05", "note")).toBe("Dentist at 9");
    expect((await Store.open(name, jan)).sheet.get("log", "2027-01-05", "note")).toBe(
      "Dentist at 9",
    );
  });

  it("keeps the notes of one account when someone else signs in on the same device", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    });
    try {
      const anna = { id: 501, email: "anna@example.com", name: "Anna", ai: false };
      const ben = { id: 502, email: "ben@example.com", name: "Ben", ai: false };
      await switchAccount(anna);
      const annas = await Store.open(dbName(lastAccount()!), jan);
      annas.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);

      await switchAccount(ben);

      expect(lastAccount()).toBe(502);
      const bens = await Store.open(dbName(502), jan);
      expect([bens.user?.email, bens.sheet.get("log", "2027-01-05", "note")]).toEqual([
        "ben@example.com",
        "",
      ]);
      const again = await Store.open(dbName(501), jan);
      expect(again.user?.email).toBe("anna@example.com");
      expect(unsent(again)).toEqual(["Dentysta 9:00"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("tells whoever is signed in which other accounts have notes here the server lacks", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    });
    try {
      const cleo = { id: 504, email: "cleo@example.com", name: "Cleo", ai: false };
      const dan = { id: 505, email: "dan@example.com", name: "Dan", ai: false };
      await switchAccount(cleo);
      const cleos = await Store.open(dbName(504), jan);
      cleos.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);
      cleos.set("log", "2027-01-06", "note", "Basen", 2000);
      // Too long for the server: it never goes, so it is not said to.
      cleos.set("log", "2027-01-07", "note", "x".repeat(NOTE_LIMIT + 1), 2500);
      await cleos.everything();
      await switchAccount(dan);
      const dans = await Store.open(dbName(505), jan);
      dans.set("log", "2027-01-05", "note", "Kino", 3000);
      await dans.everything();
      // Other tests of this file leave accounts of their own.
      const seen = async (store: Store) =>
        (await store.othersWaiting()).filter((o) => [cleo.email, dan.email].includes(o.email));

      expect(await seen(dans)).toEqual([{ email: "cleo@example.com", count: 2 }]);
      expect(await seen(cleos)).toEqual([{ email: "dan@example.com", count: 1 }]);
      await cleos.confirm(cleos.unsentCells());
      expect(await seen(dans)).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
