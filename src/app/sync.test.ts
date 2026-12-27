import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { starterLayout } from "../core/layout";
import { Store } from "./store";
import { Syncer, type SyncState } from "./sync";

interface SentCell {
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
}

/** A server that keeps notes up to 100,000 characters, like the real one. */
function server() {
  const sent: SentCell[][] = [];
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { cells } = JSON.parse(init.body as string) as { cells: SentCell[] };
    sent.push(cells);
    const refused = cells
      .filter((c) => c.value.length > 100_000)
      .map(({ page, row, col, at }) => ({ page, row, col, at, reason: "too long" }));
    return Response.json({ cursor: 0, cells: [], more: false, epoch: "e1", refused });
  });
  return sent;
}

describe("syncer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the other notes when the server refuses one, and keeps that one here", async () => {
    const store = await Store.open("syncer-refused", new Date(2027, 0, 5));
    await store.setUser({ id: 1, email: "anna@example.com", name: "Anna", ai: false });
    await store.setLayout(starterLayout("pl"), 1);
    store.set("log", "2027-01-05", "note", "x".repeat(400_000), 1000);
    store.set("log", "2027-01-06", "note", "Dentysta 9:00", 1001);
    const sent = server();
    const states: SyncState[] = [];

    await new Syncer(
      store,
      (state) => states.push(state),
      () => starterLayout("pl"),
    ).run();

    expect(sent.map((cells) => cells.map((c) => c.row))).toEqual([["2027-01-05"], ["2027-01-06"]]);
    expect(states).toEqual(["refused"]);
    expect(store.unsentCells().map((c) => c.row)).toEqual(["2027-01-05"]);
    expect(store.sheet.get("log", "2027-01-05", "note")).toHaveLength(400_000);
  });
});
