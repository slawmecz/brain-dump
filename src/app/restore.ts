import { api } from "./api";

/** What came of asking the server to bring back an earlier layout. */
export type Restored = "ok" | "moved" | "offline" | "failed";

/**
 * Saves an earlier version of the layout again, as the newest one: nothing in between is lost.
 * The server says "moved" when `base` is no longer the newest version, because the layout was
 * changed again in the meantime.
 */
export async function restoreLayout(undo: { base: number; version: number }): Promise<Restored> {
  const res = await api("/api/layout/restore", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(undo),
  }).catch(() => null);
  if (!res) return navigator.onLine ? "failed" : "offline";
  return res.ok ? "ok" : res.status === 409 ? "moved" : "failed";
}
