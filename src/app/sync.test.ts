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

interface Sent {
  cells: SentCell[];
  keepalive: boolean;
}

/**
 * A server that keeps notes up to 100,000 characters, like the real one. The first requests
 * get the given failures instead of an answer.
 */
function server({ failures = [] as (Response | Error)[], onLine = true } = {}) {
  const sent: Sent[] = [];
  vi.stubGlobal("navigator", { onLine });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { cells } = JSON.parse(init.body as string) as { cells: SentCell[] };
    sent.push({ cells, keepalive: !!init.keepalive });
    const failure = failures.shift();
    if (failure instanceof Error) throw failure;
    if (failure) return failure;
    const refused = cells
      .filter((c) => c.value.length > 100_000)
      .map(({ page, row, col, at }) => ({ page, row, col, at, reason: "too long" }));
    return Response.json({ cursor: 0, cells: [], more: false, epoch: "e1", refused });
  });
  return sent;
}

async function signedIn(name: string) {
  const store = await Store.open(name, new Date(2027, 0, 5));
  await store.setUser({ id: 1, email: "anna@example.com", name: "Anna", ai: false });
  await store.setLayout(starterLayout("pl"), 1);
  return store;
}

const syncer = (store: Store, states: SyncState[] = []) =>
  new Syncer(
    store,
    (state) => states.push(state),
    () => starterLayout("pl"),
  );

const rows = (sent: Sent[]) => sent.map(({ cells }) => cells.map((c) => c.row));

describe("syncer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the other notes when the server refuses one, and keeps that one here", async () => {
    const store = await signedIn("syncer-refused");
    store.set("log", "2027-01-05", "note", "x".repeat(400_000), 1000);
    store.set("log", "2027-01-06", "note", "Dentysta 9:00", 1001);
    const sent = server();
    const states: SyncState[] = [];

    await syncer(store, states).run();

    expect(rows(sent)).toEqual([["2027-01-05"], ["2027-01-06"]]);
    expect(states).toEqual(["refused"]);
    expect(store.unsentCells().map((c) => c.row)).toEqual(["2027-01-05"]);
    expect(store.sheet.get("log", "2027-01-05", "note")).toHaveLength(400_000);
  });

  it("tries even when the browser says it is offline", async () => {
    const store = await signedIn("syncer-offline");
    store.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);
    const sent = server({ onLine: false });
    const sync = syncer(store);

    await sync.run();

    expect(rows(sent)).toEqual([["2027-01-05"]]);
    expect(sync.state).toBe("ok");
    expect(store.unsentCells()).toEqual([]);
  });

  it.each([
    ["too big", () => new Response(null, { status: 413 })],
    ["too slow", () => new DOMException("The operation timed out.", "TimeoutError")],
  ])("sends less at a time after a request that was %s", async (kind, failure) => {
    const store = await signedIn(`syncer-${kind}`);
    for (const day of ["05", "06", "07"]) {
      store.set("log", `2027-01-${day}`, "note", "x".repeat(90_000), 1000);
    }
    const sent = server({ failures: [failure()] });
    const sync = syncer(store);

    await sync.run();
    expect(sync.state).toBe("failed");
    await sync.run();

    expect(sync.state).toBe("ok");
    expect(sent.map(({ cells }) => cells.length)).toEqual([3, 1, 2]);
    expect(store.unsentCells()).toEqual([]);
  });

  it("sends short notes in a request that outlives the page when it is hidden", async () => {
    const store = await signedIn("syncer-hidden");
    store.set("log", "2027-01-05", "note", "y".repeat(30_000), 1000);
    store.set("log", "2027-01-06", "note", "Dentysta 9:00", 1001);
    const sent = server();

    await syncer(store).flush();

    expect(rows(sent)).toEqual([["2027-01-06"]]);
    expect(sent[0].keepalive).toBe(true);
    expect(store.unsentCells().map((c) => c.row)).toEqual(["2027-01-05"]);
  });
});
