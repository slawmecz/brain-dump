import type { Layout } from "../core/layout";
import { NOTE_LIMIT } from "../core/sheet";
import { api } from "./api";
import type { Edit } from "./db";
import { cellKey, type CellValue, type Store } from "./store";

/**
 * "refused": the server can't keep a note (too long, say); it stays on this device.
 * "update": the server needs a newer version of the app.
 * "choose": the account has no layout yet; its owner picks what the notebook starts with.
 */
export type SyncState =
  | "ok"
  | "offline"
  | "signedOut"
  | "failed"
  | "refused"
  | "update"
  /** The account saved as much as it may today; the rest waits here until tomorrow. */
  | "limit"
  /** The account keeps as much as it may on the server. */
  | "full"
  | "choose";

interface SyncReply {
  cursor: number;
  cells: CellValue[];
  more: boolean;
  epoch: string;
  restart?: true;
  refused?: { page: string; row: string; col: string; at: number; reason: string }[];
  layout?: { version: number; data: Layout };
  /** This device's layout is newer than the server's, which was put back. */
  layoutAhead?: true;
}

/**
 * What this version of the app can draw: 2 is notebooks of projects too, 3 numbers read in the
 * language they were typed in, 4 hours from Clockify, 5 a project's first day, 6 a whole year's
 * months after its days, 7 sections of quotes (see appFor).
 */
const APP = 7;
const BATCH = 500;
/** Keeps one request well below the server's limit of 1 MB, even with long notes. */
const BATCH_CHARS = 300_000;
/**
 * A request that may outlive the page can carry 64 KB, and a character mostly takes up to 3
 * bytes. A rare one takes more; then the request fails and the next run sends the edit.
 */
const KEEPALIVE_CHARS = 20_000;
/** How long a slow connection gets for one request, before it is tried again with less. */
const TIMEOUT = 30_000;

/** A note the server would refuse is never sent: it could hold back every other one. */
const tooLong = (cell: Edit) => cell.value.length > NOTE_LIMIT;

const sizeOf = (cell: Edit) =>
  cell.page.length + cell.row.length + cell.col.length + cell.value.length + 60;

function nextBatch(cells: Edit[], count: number, chars: number): Edit[] {
  const batch: Edit[] = [];
  let size = 0;
  for (const cell of cells) {
    size += sizeOf(cell);
    if (batch.length && (batch.length === count || size > chars)) break;
    batch.push(cell);
  }
  return batch;
}

const post = (url: string, body: unknown, init: RequestInit = {}) =>
  api(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
    ...init,
  });

/**
 * Sends unsent edits and fetches newer ones, a moment after typing stops and every minute.
 * Edits wait on the device for as long as it is offline, weeks if need be.
 */
export class Syncer {
  state: SyncState = "ok";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private again = false;
  /** Smaller after a request that was too big or too slow, back up after one that worked. */
  private batch = BATCH;
  private chars = BATCH_CHARS;

  constructor(
    private store: Store,
    private onState: (state: SyncState) => void,
  ) {}

  soon(delay = 1500): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), delay);
  }

  /** Resolves when everything typed before the call has had its turn to go out. */
  run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          this.setState(await this.once());
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private setState(state: SyncState) {
    if (state === this.state) return;
    this.state = state;
    this.onState(state);
  }

  /**
   * When the page is hidden, and so may be closing, sends what fits in one request that can
   * outlive it. Its answer marks those edits as sent and, for a note that lost to a later text,
   * shows that one; the next run brings the rest.
   */
  async flush(): Promise<void> {
    if (!this.store.user) return;
    const small = this.store.unsentCells().filter((cell) => sizeOf(cell) <= KEEPALIVE_CHARS);
    const sent = nextBatch(small, BATCH, KEEPALIVE_CHARS);
    if (!sent.length) return;
    try {
      const res = await post("/api/sync", this.body(sent), { keepalive: true });
      if (!res.ok) return;
      const reply: SyncReply = await res.json();
      const refused = new Set((reply.refused ?? []).map((r) => cellKey(r.page, r.row, r.col)));
      await this.store.confirm(sent.filter((cell) => !refused.has(cell.k)));
      // After a put-back the next run starts over. Else only the cells sent are taken in, and
      // the cursor stays: the next run asks from there for everything else.
      if (reply.restart || (this.store.epoch !== null && reply.epoch !== this.store.epoch)) return;
      const keys = new Set(sent.map((cell) => cell.k));
      const own = reply.cells.filter((c) => keys.has(cellKey(c.page, c.row, c.col)));
      if (own.length) await this.store.receive(own, undefined, sent);
    } catch {
      // The edits stay unsent and go with the next run.
    }
  }

  private body(cells: Edit[]) {
    return {
      app: APP,
      user: this.store.user!.id,
      cursor: this.store.cursor,
      layoutVersion: this.store.layoutVersion,
      now: Date.now(),
      cells: cells.map(({ page, row, col, value, at, typed, resent }) =>
        resent ? { page, row, col, value, at, resent: true } : { page, row, col, value, at, typed },
      ),
    };
  }

  private shrink() {
    this.batch = Math.max(1, Math.floor(this.batch / 2));
    this.chars = Math.max(1, Math.floor(this.chars / 2));
  }

  private grow() {
    this.batch = Math.min(BATCH, this.batch * 2);
    this.chars = Math.min(BATCH_CHARS, this.chars * 2);
  }

  private async once(): Promise<SyncState> {
    if (!this.store.user) return "signedOut";
    // Always tried: browsers can say they are offline on a connection that works.
    let triedLayout = false;
    let restarted = false;
    // Refused cells stay unsent on this device and are left out until the next round.
    const refused = new Set<string>();
    // Over the account's limits this device's notes wait, but what others wrote still comes in.
    let over: "full" | "limit" | null = null;
    // A note whose request failed when it went alone (too long for this connection, say) waits
    // for the next run, so that the notes typed after it still go out.
    let stuck: string | null = null;
    try {
      for (;;) {
        const waiting = this.store.unsentCells();
        const unsent = over
          ? []
          : waiting.filter((cell) => !tooLong(cell) && !refused.has(cell.k) && cell.k !== stuck);
        const sent = nextBatch(unsent, this.batch, this.chars);
        const res = await post("/api/sync", this.body(sent)).catch((e: Error) => {
          if (e.name === "TimeoutError") return null;
          throw e;
        });
        // 409: the browser is signed in to another account than the one these notes belong to.
        if (res?.status === 401 || res?.status === 409) return "signedOut";
        if (res?.status === 426) return "update";
        if (res?.status === 507 || res?.status === 429) {
          // Less at a time, so what still fits in today's allowance goes out.
          if (res.status === 429) this.shrink();
          if (over || !sent.length) return res.status === 507 ? "full" : "limit";
          over = res.status === 507 ? "full" : "limit";
          continue;
        }
        if (!res || res.status === 413 || res.status >= 500) {
          this.shrink();
          if (sent.length === 1 && !stuck && unsent.length > 1) {
            stuck = sent[0].k;
            continue;
          }
          if (res) return "failed";
          return navigator.onLine ? "failed" : "offline";
        }
        if (!res.ok) return "failed";
        if (sent.length) this.grow();
        const reply: SyncReply = await res.json();
        if (reply.restart || (this.store.epoch !== null && reply.epoch !== this.store.epoch)) {
          // Restored from a backup. Once is enough: a server that keeps changing is broken.
          if (restarted) return "failed";
          restarted = true;
          await this.store.startOver(reply.epoch);
          continue;
        }
        if (this.store.epoch === null) await this.store.setEpoch(reply.epoch);
        for (const r of reply.refused ?? []) refused.add(cellKey(r.page, r.row, r.col));
        await this.store.confirm(sent.filter((cell) => !refused.has(cell.k)));
        await this.store.receive(reply.cells, reply.cursor, sent);
        if (reply.layout && !this.store.offerLayout) {
          await this.store.setLayout(reply.layout.data, reply.layout.version);
        }
        if (reply.more || sent.length < unsent.length) continue;
        // The server has no layout either, or it would have sent it.
        if (!this.store.layout) return "choose";
        if (over) return over;
        if ((reply.layoutAhead || this.store.offerLayout) && !triedLayout) {
          triedLayout = true;
          await this.resendLayout();
          continue;
        }
        if (refused.size || waiting.some(tooLong)) return "refused";
        return stuck ? "failed" : "ok";
      }
    } catch (e) {
      if ((e as Error).name === "TimeoutError") this.shrink();
      return navigator.onLine ? "failed" : "offline";
    }
  }

  /**
   * Saves a new layout, such as what a new notebook starts with or one more project, and the
   * rows it starts with. False when another device changed the layout first: then the sync that
   * follows brings that one.
   */
  async saveLayout(
    layout: Layout,
    rows: [string, string, string, string][] = [],
    fresh = false,
  ): Promise<boolean> {
    const base = this.store.layoutVersion;
    const res = await post("/api/layout", fresh ? { base, layout, fresh } : { base, layout });
    if (res.status === 409) {
      void this.run();
      return false;
    }
    if (!res.ok) throw new Error(`Saving the layout failed: ${res.status}`);
    // As the server saved it: after a change of language it reads numbers as before.
    const saved = (await res.json()) as { version: number; layout: Layout };
    await this.store.setLayout(saved.layout, saved.version);
    for (const [page, row, col, value] of rows) this.store.set(page, row, col, value);
    void this.run();
    return true;
  }

  /** The server was put back to an older layout than this device's: this one goes back up. */
  private async resendLayout(): Promise<void> {
    const { layout, layoutVersion: version } = this.store;
    if (layout) {
      const res = await post("/api/layout/resend", { version, layout });
      // The next round brings the newest: one saved since the put-back stays the newest when
      // this one would hide notes in it. 409: the server holds this one or a newer one by now.
      if (!res.ok && res.status !== 409)
        throw new Error(`Sending the layout failed: ${res.status}`);
    }
    if (this.store.offerLayout) await this.store.layoutOffered();
  }
}
