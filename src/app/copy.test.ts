import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { starterLayout } from "../core/layout";
import { unpack } from "../export/test-helpers";
import { makeCopy, serverHistory, serverLayouts } from "./copy";
import { Store } from "./store";

const jan = new Date(2027, 0, 5);
let n = 0;

/**
 * Answers the URLs it knows; anything else is a server error. Like the real server, it refuses a
 * tab that shows another account than the one signed in.
 */
function server(answers: Record<string, unknown>, signedIn = 7) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    asked.push(url);
    const shown = new Headers(init?.headers).get("x-account");
    if (shown !== null && shown !== String(signedIn)) return new Response("", { status: 401 });
    return url in answers ? Response.json(answers[url]) : new Response("", { status: 500 });
  });
  return asked;
}

const version = (id: number, seq: number, value: string) => ({
  id,
  seq,
  page: "log",
  row: "2027-01-05",
  col: "hours",
  value,
  at: id * 1000,
});

const saved = (version: number) => ({
  version,
  at: version * 1000,
  restores: null,
  layout: { ...starterLayout("pl"), fontSize: 20 + version },
});

async function account() {
  const store = await Store.open(`copy-${++n}`, jan);
  await store.setUser({ id: 7, email: "test@example.com", name: "Test", ai: false });
  await store.setLayout(starterLayout("pl"), 2);
  store.set("log", "2027-01-05", "hours", "3", 1000);
  return store;
}

const notesOf = (bytes: Uint8Array) => {
  const files = unpack(bytes).files;
  return {
    notes: JSON.parse(files.get("notes.json")!.toString("utf8")),
    readme: files.get("CZYTAJ.txt")!.toString("utf8"),
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a copy of the notes", () => {
  it("steps through the whole history on the server", async () => {
    const asked = server({
      "/api/history?after=0&id=0": {
        versions: [version(1, 1, "3"), version(2, 2, "4")],
        more: true,
      },
      "/api/history?after=2&id=2": { versions: [version(3, 2, "5")], more: false },
    });

    const history = await serverHistory();

    expect(asked).toEqual(["/api/history?after=0&id=0", "/api/history?after=2&id=2"]);
    expect(history).toEqual(
      ["3", "4", "5"].map((value, i) => ({
        page: "log",
        row: "2027-01-05",
        col: "hours",
        value,
        at: (i + 1) * 1000,
      })),
    );
  });

  it("has no history from the server when one step of it fails", async () => {
    server({ "/api/history?after=0&id=0": { versions: [version(1, 1, "3")], more: true } });
    expect(await serverHistory()).toBeNull();
  });

  it("reads every layout, oldest first", async () => {
    const newest = Array.from({ length: 10 }, (_, i) => saved(12 - i));
    const asked = server({
      "/api/layouts": { layouts: newest, more: true, older: saved(2) },
      "/api/layouts?before=3": { layouts: [saved(2), saved(1)], more: false, older: null },
    });

    const layouts = await serverLayouts();

    expect(asked).toEqual(["/api/layouts", "/api/layouts?before=3"]);
    expect(layouts!.map((l) => l.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(layouts![0]).toEqual({ version: 1, at: 1000, layout: saved(1).layout });
  });

  it("sends what is waiting first and then takes the whole history from the server", async () => {
    const store = await account();
    const asked = server({
      "/api/history?after=0&id=0": {
        versions: [version(1, 1, "2"), version(2, 2, "3")],
        more: false,
      },
      "/api/layouts": { layouts: [saved(2), saved(1)], more: false, older: null },
    });
    const sync = vi.fn(async () => {
      expect(asked).toEqual([]);
      await store.confirm(store.unsentCells());
    });

    const copy = await makeCopy(store, sync, new Date(2027, 0, 5, 12).getTime());

    expect(sync).toHaveBeenCalledOnce();
    expect([copy.name, copy.complete]).toEqual(["notatki-test-2027-01-05.zip", true]);
    const { notes, readme } = notesOf(copy.bytes);
    expect(notes.historyComplete).toBe(true);
    expect(notes.history.map((h: { value: string }) => h.value)).toEqual(["2", "3"]);
    expect(notes.layouts.map((l: { version: number }) => l.version)).toEqual([1, 2]);
    expect(notes.cells).toEqual([
      { page: "log", row: "2027-01-05", col: "hours", value: "3", at: 1000 },
    ]);
    expect(notes.log).toEqual([
      { page: "log", row: "2027-01-05", col: "hours", value: "3", at: 1000, sent: true },
    ]);
    expect(readme).toContain("Historia jest pełna");
  });

  it("makes a copy from this device alone when the server can't be reached", async () => {
    const store = await account();
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });

    const copy = await makeCopy(store, async () => {});

    expect(copy.complete).toBe(false);
    const { notes, readme } = notesOf(copy.bytes);
    expect(notes.historyComplete).toBe(false);
    expect(notes.history).toEqual([
      { page: "log", row: "2027-01-05", col: "hours", value: "3", at: 1000 },
    ]);
    expect(notes.layouts).toEqual([{ version: 2, layout: starterLayout("pl") }]);
    expect(notes.log.map((edit: { sent: boolean }) => edit.sent)).toEqual([false]);
    expect(readme).toContain("Historia nie jest pełna");
  });

  it("takes neither list from the server when only one of them could be read", async () => {
    const store = await account();
    server({
      "/api/history?after=0&id=0": {
        versions: [version(1, 1, "2"), version(2, 2, "3")],
        more: false,
      },
    });

    const copy = await makeCopy(store, async () => {});

    expect(copy.complete).toBe(false);
    const { notes } = notesOf(copy.bytes);
    expect(notes.history.map((h: { value: string }) => h.value)).toEqual(["3"]);
    expect(notes.layouts.map((l: { version: number }) => l.version)).toEqual([2]);
  });

  it("takes nothing from the server after another account signed in on this browser", async () => {
    const store = await account();
    server(
      {
        "/api/history?after=0&id=0": { versions: [version(1, 1, "9")], more: false },
        "/api/layouts": { layouts: [saved(1)], more: false, older: null },
      },
      8,
    );

    const copy = await makeCopy(store, async () => {});

    expect(copy.complete).toBe(false);
    const { notes } = notesOf(copy.bytes);
    expect(notes.history.map((h: { value: string }) => h.value)).toEqual(["3"]);
    expect(notes.layouts.map((l: { version: number }) => l.version)).toEqual([2]);
  });
});
