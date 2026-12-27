import type { Layout } from "../core/layout";
import type { StoredCell } from "./db";
import { cellKey, type CellValue, type Store } from "./store";

/** "refused": the server can't keep a note (too long, say); it stays on this device. */
export type SyncState = "ok" | "offline" | "signedOut" | "failed" | "refused";

interface SyncReply {
  cursor: number;
  cells: CellValue[];
  more: boolean;
  epoch: string;
  restart?: true;
  refused?: { page: string; row: string; col: string; at: number; reason: string }[];
  layout?: { version: number; data: Layout };
}

const BATCH = 500;
/** Keeps one request well below the server's limit of 1 MB, even with long notes. */
const BATCH_CHARS = 300_000;

function nextBatch(cells: StoredCell[]): StoredCell[] {
  const batch: StoredCell[] = [];
  let size = 0;
  for (const cell of cells) {
    size += cell.page.length + cell.row.length + cell.col.length + cell.value.length + 60;
    if (batch.length && (batch.length === BATCH || size > BATCH_CHARS)) break;
    batch.push(cell);
  }
  return batch;
}

const post = (url: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/**
 * Sends unsent edits and fetches newer ones, a moment after typing stops and every minute.
 * Edits wait on the device for as long as it is offline, weeks if need be.
 */
export class Syncer {
  state: SyncState = "ok";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private again = false;

  constructor(
    private store: Store,
    private onState: (state: SyncState) => void,
    /** The layout a new account starts with. */
    private firstLayout: () => Layout,
  ) {}

  soon(delay = 1500): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), delay);
  }

  async run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        this.setState(await this.once());
      } while (this.again);
    } finally {
      this.running = false;
    }
  }

  private setState(state: SyncState) {
    if (state === this.state) return;
    this.state = state;
    this.onState(state);
  }

  private async once(): Promise<SyncState> {
    const user = this.store.user;
    if (!user) return "signedOut";
    if (!navigator.onLine) return "offline";
    let triedLayout = false;
    // Refused cells stay unsent on this device and are left out until the next round.
    const refused = new Set<string>();
    try {
      for (;;) {
        const unsent = this.store.unsentCells().filter((cell) => !refused.has(cell.k));
        const sent = nextBatch(unsent);
        const res = await post("/api/sync", {
          app: 1,
          user: user.id,
          cursor: this.store.cursor,
          layoutVersion: this.store.layoutVersion,
          now: Date.now(),
          cells: sent.map(({ page, row, col, value, at }) => ({ page, row, col, value, at })),
        });
        // 409: the browser is signed in to another account than the one these notes belong to.
        if (res.status === 401 || res.status === 409) return "signedOut";
        if (!res.ok) return "failed";
        const reply: SyncReply = await res.json();
        for (const r of reply.refused ?? []) refused.add(cellKey(r.page, r.row, r.col));
        await this.store.confirm(sent.filter((cell) => !refused.has(cell.k)));
        await this.store.receive(reply.cells, reply.cursor);
        if (reply.layout) await this.store.setLayout(reply.layout.data, reply.layout.version);
        if (reply.more || sent.length < unsent.length) continue;
        if (!this.store.layout && !triedLayout) {
          triedLayout = true;
          // Another device may have saved one first; the next round brings it.
          if (!(await this.startLayout())) continue;
        }
        return refused.size ? "refused" : "ok";
      }
    } catch {
      return navigator.onLine ? "failed" : "offline";
    }
  }

  private async startLayout(): Promise<boolean> {
    const layout = this.firstLayout();
    const res = await post("/api/layout", { base: 0, layout });
    if (res.status === 409) return false;
    if (!res.ok) throw new Error(`Saving the layout failed: ${res.status}`);
    const { version } = (await res.json()) as { version: number };
    await this.store.setLayout(layout, version);
    return true;
  }
}
