import type { Layout } from "../core/layout";
import type { CellValue, Store } from "./store";

export type SyncState = "ok" | "offline" | "signedOut" | "failed";

interface SyncReply {
  cursor: number;
  cells: CellValue[];
  more: boolean;
  layout?: { version: number; data: Layout };
}

const BATCH = 500;

/** Sends unsent edits and fetches newer ones, a moment after typing stops and every minute. */
export class Syncer {
  state: SyncState = "ok";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private again = false;

  constructor(
    private store: Store,
    private onState: (state: SyncState) => void,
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
    if (!navigator.onLine) return "offline";
    try {
      for (;;) {
        const sent = this.store.unsentCells().slice(0, BATCH);
        const res = await fetch("/api/sync", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            cursor: this.store.cursor,
            layoutVersion: this.store.layoutVersion,
            cells: sent.map(({ page, row, col, value, at }) => ({ page, row, col, value, at })),
          }),
        });
        if (res.status === 401) return "signedOut";
        if (!res.ok) return "failed";
        const reply: SyncReply = await res.json();
        await this.store.confirm(sent);
        await this.store.receive(reply.cells, reply.cursor);
        if (reply.layout) await this.store.setLayout(reply.layout.data, reply.layout.version);
        if (!reply.more && sent.length < BATCH) return "ok";
      }
    } catch {
      return navigator.onLine ? "failed" : "offline";
    }
  }
}
