import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { starterLayout, type Layout } from "../core/layout";
import { paperLayout, paperRows, starterCells } from "../core/starters";
import { Store } from "./store";
import { Syncer, type SyncState } from "./sync";

interface SentCell {
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
  resent?: true;
}

interface Sent {
  cells: SentCell[];
  keepalive: boolean;
}

/** The layouts this device offered the server after its database was put back. */
let offered: { version: number; layout: Layout }[] = [];

/**
 * A server, signed in to `account` on this browser, that takes requests up to 1 MiB and keeps
 * notes up to 100,000 characters, like the real one. The first requests get the given failures
 * instead of an answer, the next ones the given replies.
 */
function server({
  failures = [] as (Response | Error)[],
  replies = [] as object[],
  epoch = "e1",
  onLine = true,
  account = 1,
  narrow = Infinity,
  offerAnswer = 409,
} = {}) {
  const sent: Sent[] = [];
  offered = [];
  vi.stubGlobal("navigator", { onLine });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/layout/resend") {
      offered.push(JSON.parse(init.body as string));
      return new Response(null, { status: offerAnswer });
    }
    const { cells } = JSON.parse(init.body as string) as { cells: SentCell[] };
    sent.push({ cells, keepalive: !!init.keepalive });
    if (new Headers(init.headers).get("x-account") !== String(account)) {
      return new Response(null, { status: 401 });
    }
    // A connection that can't carry a request of more than `narrow` characters in time.
    if ((init.body as string).length > narrow) {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }
    const failure = failures.shift();
    if (failure instanceof Error) throw failure;
    if (failure) return failure;
    if (new Blob([init.body as string]).size > 1 << 20) return new Response(null, { status: 413 });
    const refused = cells
      .filter((c) => c.value.length > 100_000)
      .map(({ page, row, col, at }) => ({ page, row, col, at, reason: "too long" }));
    return Response.json({ cursor: 0, cells: [], more: false, epoch, refused, ...replies.shift() });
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
  new Syncer(store, (state) => states.push(state));

const rows = (sent: Sent[]) => sent.map(({ cells }) => cells.map((c) => c.row));
const unsentRows = (store: Store) => store.unsentCells().map((c) => c.row);

describe("syncer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("never sends a note longer than the server keeps, and keeps it here", async () => {
    const store = await signedIn("syncer-refused");
    store.set("log", "2027-01-05", "note", "x".repeat(1_100_000), 1000);
    store.set("log", "2027-01-06", "note", "Dentysta 9:00", 1001);
    const sent = server();
    const states: SyncState[] = [];
    const sync = syncer(store, states);

    await sync.run();
    await sync.run();

    expect(rows(sent)).toEqual([["2027-01-06"], []]);
    expect(states).toEqual(["refused"]);
    expect(unsentRows(store)).toEqual(["2027-01-05"]);
    expect(store.sheet.get("log", "2027-01-05", "note")).toHaveLength(1_100_000);
  });

  it("keeps a note too long for the server in this device's history once it is replaced", async () => {
    const store = await signedIn("syncer-replaced");
    store.set("log", "2027-01-05", "note", "x".repeat(400_000), 1000);
    const sent = server();
    const sync = syncer(store);
    await sync.run();
    expect(sync.state).toBe("refused");

    store.set("log", "2027-01-05", "note", "Dentysta 9:00", 2000);
    await sync.run();

    expect(sync.state).toBe("ok");
    expect(rows(sent)).toEqual([[], ["2027-01-05"]]);
    const { log } = await store.everything();
    expect(log.map((edit) => [edit.value.length, edit.sent])).toEqual([
      [400_000, 2],
      [13, 1],
    ]);
    const again = await Store.open("syncer-replaced", new Date(2027, 0, 5));
    expect(again.unsentCells()).toEqual([]);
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

  it("sends the notes typed after one that can't get through, which waits", async () => {
    const store = await signedIn("syncer-stuck");
    store.set("notes", "long", "text", "x".repeat(30_000), 1000);
    store.set("log", "2027-01-05", "note", "Dentist at 9", 2000);
    store.set("log", "2027-01-06", "note", "Milk", 3000);
    server({ narrow: 20_000 });
    const sync = syncer(store);

    for (let i = 0; i < 12; i++) await sync.run();

    expect(sync.state).toBe("failed");
    expect(store.unsentCells().map((edit) => edit.row)).toEqual(["long"]);
  });

  it("waits with what the server takes no more today, and sends less at a time", async () => {
    const store = await signedIn("syncer-allowance");
    for (const day of ["05", "06", "07"]) {
      store.set("log", `2027-01-${day}`, "note", "x".repeat(90_000), 1000);
    }
    const sent = server({ failures: [new Response(null, { status: 429 })] });
    const sync = syncer(store);

    await sync.run();
    expect(sync.state).toBe("limit");
    expect(unsentRows(store)).toHaveLength(3);
    await sync.run();

    expect(sync.state).toBe("ok");
    // After the refusal one request without notes, for what other devices wrote.
    expect(sent.map(({ cells }) => cells.length)).toEqual([3, 0, 1, 2]);
    expect(store.unsentCells()).toEqual([]);
  });

  it("keeps the notes here when the account has no more room on the server", async () => {
    const store = await signedIn("syncer-full");
    store.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);
    server({ failures: [new Response(null, { status: 507 })] });
    const sync = syncer(store);

    await sync.run();

    expect(sync.state).toBe("full");
    expect(unsentRows(store)).toEqual(["2027-01-05"]);
  });

  it.each([
    [507, "full"],
    [429, "limit"],
  ] as const)("at %i still gets what other devices wrote", async (status, state) => {
    const store = await signedIn(`syncer-over-${status}`);
    store.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);
    const phone = { page: "log", row: "2027-01-04", col: "note", value: "z telefonu", at: 500 };
    const sent = server({
      failures: [new Response(null, { status })],
      replies: [{ cursor: 7, cells: [phone] }],
    });
    const sync = syncer(store);

    await sync.run();

    expect(sync.state).toBe(state);
    expect(rows(sent)).toEqual([["2027-01-05"], []]);
    expect(store.sheet.get("log", "2027-01-04", "note")).toBe("z telefonu");
    expect(store.cursor).toBe(7);
    expect(unsentRows(store)).toEqual(["2027-01-05"]);
  });

  it("keeps the notes here when another account signed in on this browser", async () => {
    const store = await signedIn("syncer-other-account");
    store.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);
    server({ account: 2 });
    const sync = syncer(store);

    await sync.run();

    expect(sync.state).toBe("signedOut");
    expect(unsentRows(store)).toEqual(["2027-01-05"]);
  });

  it("lets a second call wait until a note typed during a sync has gone out too", async () => {
    const store = await signedIn("syncer-waits");
    store.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);
    const sent = server();
    const sync = syncer(store);

    const first = sync.run();
    store.set("log", "2027-01-06", "note", "Kup mleko", 1001);
    await sync.run();

    expect(rows(sent)).toEqual([["2027-01-05"], ["2027-01-06"]]);
    expect(store.unsentCells()).toEqual([]);
    await first;
  });

  it("remembers the server's database at the first sync", async () => {
    const store = await signedIn("syncer-first");
    store.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);
    const sent = server();

    await syncer(store).run();

    expect(rows(sent)).toEqual([["2027-01-05"]]);
    expect(store.epoch).toBe("e1");
  });

  it("sends every note again when the server was restored from a backup", async () => {
    const store = await signedIn("syncer-restored");
    await store.setEpoch("e1");
    const older = { page: "log", row: "2027-01-04", col: "note" };
    await store.receive([{ ...older, value: "Dentysta 9:00", at: 5000 }], 10);
    store.set("log", "2027-01-05", "note", "Kup mleko", 6000);
    // The restored server has an older text of the first note.
    const sent = server({
      epoch: "e2",
      replies: [{ restart: true, cells: [{ ...older, value: "Dentysta", at: 100 }] }],
    });

    await syncer(store).run();

    expect(sent.map(({ cells }) => cells.map((c) => [c.value, c.resent ?? false]))).toEqual([
      [["Kup mleko", false]],
      [
        ["Kup mleko", false],
        ["Dentysta 9:00", true],
      ],
      // After it offered its layout, for the newest one.
      [],
    ]);
    expect(offered).toEqual([{ version: 1, layout: starterLayout("pl") }]);
    expect(store.sheet.get("log", "2027-01-04", "note")).toBe("Dentysta 9:00");
    expect(store.epoch).toBe("e2");
    expect(store.unsentCells()).toEqual([]);
  });

  it("offers its layout once after the server was put back, before it takes the server's", async () => {
    const store = await signedIn("syncer-offer");
    await store.setEpoch("e1");
    const mine = store.layout;
    const newer = { ...starterLayout("pl"), fontSize: 24 };
    const layout = { version: 5, data: newer };
    server({ epoch: "e2", replies: [{ restart: true }, { layout }, { layout }] });

    await syncer(store).run();

    expect(offered).toEqual([{ version: 1, layout: mine }]);
    expect([store.layoutVersion, store.layout]).toEqual([5, newer]);
  });

  it("still offers its layout when the tab closed after the start over", async () => {
    const store = await signedIn("syncer-offer-closed");
    await store.setEpoch("e1");
    const mine = store.layout;
    server({ epoch: "e2", replies: [{ restart: true }], offerAnswer: 503 });
    await syncer(store).run();

    const reopened = await Store.open("syncer-offer-closed", new Date(2027, 0, 5));
    const layout = { version: 5, data: { ...starterLayout("pl"), fontSize: 24 } };
    server({ epoch: "e2", replies: [{ layout }, { layout }] });
    await syncer(reopened).run();

    expect(offered).toEqual([{ version: 1, layout: mine }]);
    expect(reopened.layoutVersion).toBe(5);
  });

  it("asks what the notebook starts with when neither this device nor the server has a layout", async () => {
    const store = await Store.open("syncer-choose", new Date(2027, 0, 5));
    await store.setUser({ id: 1, email: "anna@example.com", name: "Anna", ai: false });
    server();
    const states: SyncState[] = [];

    await syncer(store, states).run();

    expect(states).toEqual(["choose"]);
    expect(store.layout).toBeNull();
  });

  it("sends when each note was last typed by this device's clock, beside its stamp", async () => {
    const store = await signedIn("syncer-typed");
    // From the server, whose clock is ahead of this device's: the edit is stamped after it.
    const dentist = { page: "log", row: "2027-01-05", col: "note", value: "Dentysta" };
    await store.receive([{ ...dentist, at: 5000 }], 1);
    store.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);
    const sent = server();

    await syncer(store).run();

    expect(sent[0].cells).toEqual([{ ...dentist, value: "Dentysta 9:00", at: 5001, typed: 1000 }]);
  });

  it("saves the layout chosen for a new notebook, then sends the rows it starts with", async () => {
    const store = await Store.open("syncer-chosen", new Date(2027, 0, 5));
    await store.setUser({ id: 1, email: "anna@example.com", name: "Anna", ai: false });
    const requests: { url: string; body: { cells?: SentCell[] } }[] = [];
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      requests.push({ url, body });
      if (url === "/api/layout") return Response.json({ version: 1, layout: body.layout });
      return Response.json({ cursor: 0, cells: [], more: false, epoch: "e1" });
    });
    const layout = paperLayout("pl");
    const starter = starterCells(paperRows("pl"));
    const sync = syncer(store);

    expect(await sync.saveLayout(layout, starter, true)).toBe(true);
    await sync.run();

    expect(requests[0]).toEqual({ url: "/api/layout", body: { base: 0, layout, fresh: true } });
    expect(store.layout).toEqual(layout);
    expect(store.layoutVersion).toBe(1);
    const sent = requests.flatMap(({ body }) => body.cells ?? []);
    const cells = sent.map(({ page, row, col, value }) => [page, row, col, value]);
    expect(cells.sort()).toEqual([...starter].sort());
    expect(store.unsentCells()).toEqual([]);
  });

  it("keeps the layout as the server saved it, which reads numbers as they were typed", async () => {
    const store = await signedIn("syncer-layout-saved");
    const english = { ...store.layout!, lang: "en" as const };
    const saved = { ...english, numbers: "pl" as const };
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", async (url: string) => {
      if (url === "/api/layout") return Response.json({ version: 2, layout: saved });
      return Response.json({ cursor: 0, cells: [], more: false, epoch: "e1" });
    });

    expect(await syncer(store).saveLayout(english)).toBe(true);

    expect(store.layout).toEqual(saved);
    expect(store.layoutVersion).toBe(2);
  });

  it("takes the layout another device chose first, without the rows of this choice", async () => {
    const store = await Store.open("syncer-chosen-elsewhere", new Date(2027, 0, 5));
    await store.setUser({ id: 1, email: "anna@example.com", name: "Anna", ai: false });
    const theirs = paperLayout("en");
    const sent: SentCell[] = [];
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url === "/api/layout") return new Response(null, { status: 409 });
      sent.push(...(JSON.parse(init.body as string) as { cells: SentCell[] }).cells);
      const layout = { version: 1, data: theirs };
      return Response.json({ cursor: 0, cells: [], more: false, epoch: "e1", layout });
    });
    const sync = syncer(store);

    expect(await sync.saveLayout(paperLayout("pl"), starterCells(paperRows("pl")))).toBe(false);
    await sync.run();

    expect(store.layout).toEqual(theirs);
    expect(sync.state).toBe("ok");
    expect(sent).toEqual([]);
    expect(store.sheet.get("events", "cinema", "name")).toBe("");
  });

  it("gives its layout back when the server was put back to an older one", async () => {
    const store = await signedIn("syncer-layout-back");
    const requests: { url: string; body: object }[] = [];
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      requests.push({ url, body: JSON.parse(init.body as string) });
      if (url === "/api/layout/resend") return Response.json({ version: 1 });
      const ahead = requests.length === 1 ? { layoutAhead: true } : {};
      return Response.json({ cursor: 0, cells: [], more: false, epoch: "e1", ...ahead });
    });
    const states: SyncState[] = [];

    await syncer(store, states).run();

    expect(requests.map((r) => r.url)).toEqual(["/api/sync", "/api/layout/resend", "/api/sync"]);
    expect(requests[1].body).toEqual({ version: 1, layout: starterLayout("pl") });
    expect(states).toEqual([]);
  });

  it("asks for a newer app when the server no longer syncs with this one", async () => {
    const store = await signedIn("syncer-update");
    store.set("log", "2027-01-05", "note", "Dentysta 9:00", 1000);
    server({ failures: [new Response(null, { status: 426 })] });
    const sync = syncer(store);

    await sync.run();

    expect(sync.state).toBe("update");
    expect(unsentRows(store)).toEqual(["2027-01-05"]);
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

  it("shows the value that a text it sent lost to, though that value was there before", async () => {
    const store = await signedIn("syncer-lost-to-replaced");
    const note = { page: "log", row: "2027-01-05", col: "note" };
    await store.receive([{ ...note, value: "Dentysta 9:00", at: 1000, seq: 4 }], 4);
    store.set("log", "2027-01-05", "note", "Dentysta 10:00", 2000);
    // Stamped before the value it replaced (the clock was put forward meanwhile), so it lost.
    const lost = { ...note, value: "Dentysta 9:00", at: 1000, seq: 4 };
    server({ replies: [{ cursor: 4, cells: [lost] }] });

    await syncer(store).run();

    expect(store.sheet.get("log", "2027-01-05", "note")).toBe("Dentysta 9:00");
    expect(store.unsentCells()).toEqual([]);

    // The same when the text goes as the page is hidden.
    store.set("log", "2027-01-05", "note", "Dentysta 10:00", 3000);
    server({ replies: [{ cells: [lost] }] });
    await syncer(store).flush();
    expect(store.sheet.get("log", "2027-01-05", "note")).toBe("Dentysta 9:00");
  });

  it("shows the text that won over one sent as the page was hidden", async () => {
    const name = "syncer-hidden-lost";
    const store = await signedIn(name);
    await store.receive([], 3);
    store.set("log", "2027-01-05", "note", "Dentysta", 1000);
    const note = { page: "log", col: "note", at: 5000 };
    server({
      replies: [
        {
          cursor: 9,
          cells: [
            { ...note, row: "2027-01-05", value: "Dentysta 10:00", seq: 8 },
            { ...note, row: "2027-01-06", value: "Kino", seq: 9 },
          ],
        },
      ],
    });

    await syncer(store).flush();

    expect(store.sheet.get("log", "2027-01-05", "note")).toBe("Dentysta 10:00");
    expect(store.unsentCells()).toEqual([]);
    // The rest comes with the next run, which asks from where the last one ended.
    expect(store.sheet.get("log", "2027-01-06", "note")).toBe("");
    expect(store.cursor).toBe(3);
    const again = await Store.open(name, new Date(2027, 0, 5));
    expect(again.sheet.get("log", "2027-01-05", "note")).toBe("Dentysta 10:00");
    expect(again.cursor).toBe(3);
  });
});
