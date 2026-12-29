import { useRef, useState } from "preact/hooks";
import { buildExport, type ExportCell, type ExportData } from "../export/build";
import { api } from "./api";
import type { Strings } from "./i18n";
import type { Store } from "./store";

interface Version extends ExportCell {
  id: number;
  seq: number;
}

interface Saved {
  version: number;
  at: number;
  layout: unknown;
}

const cell = ({ page, row, col, value, at }: ExportCell): ExportCell => ({
  page,
  row,
  col,
  value,
  at,
});

async function get<T>(url: string): Promise<T | null> {
  const res = await api(url).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

/** Every version of every cell the server has, oldest first; null if any step can't be read. */
export async function serverHistory(): Promise<ExportCell[] | null> {
  const all: ExportCell[] = [];
  let after = { seq: 0, id: 0 };
  for (;;) {
    const step = await get<{ versions: Version[]; more: boolean }>(
      `/api/history?after=${after.seq}&id=${after.id}`,
    );
    if (!step) return null;
    all.push(...step.versions.map(cell));
    const last = step.versions.at(-1);
    if (!step.more || !last) return all;
    after = { seq: last.seq, id: last.id };
  }
}

/** Every saved version of the layout, oldest first; null if a page can't be read. */
export async function serverLayouts(): Promise<Saved[] | null> {
  const all: Saved[] = [];
  let url = "/api/layouts";
  for (;;) {
    const page = await get<{ layouts: Saved[]; more: boolean }>(url);
    if (!page) return null;
    all.push(...page.layouts.map(({ version, at, layout }) => ({ version, at, layout })));
    const last = page.layouts.at(-1);
    if (!page.more || !last) return all.reverse();
    url = `/api/layouts?before=${last.version}`;
  }
}

/**
 * All notes of the account in one ZIP file (see src/export). The history and the layouts come
 * whole from the server or, when it can't be reached, from this device, and the file says which.
 */
export async function makeCopy(store: Store, sync: () => Promise<void>, now = Date.now()) {
  const user = store.user!;
  // What this device has not sent yet goes first, so that the server's history has it too.
  await sync();
  const [device, history, layouts] = await Promise.all([
    store.everything(),
    serverHistory(),
    serverLayouts(),
  ]);
  const complete = history !== null && layouts !== null;
  const current = store.layout ? [{ version: store.layoutVersion, layout: store.layout }] : [];
  const data: ExportData = {
    exportedAt: now,
    account: { id: user.id, email: user.email, name: user.name },
    layout: store.layout,
    layoutVersion: store.layoutVersion,
    layouts: complete ? layouts : current,
    cells: device.cells.map(cell),
    history: complete ? history : device.log.map(cell),
    historyComplete: complete,
    log: device.log.map((edit) => ({ ...cell(edit), sent: edit.sent === 1 })),
  };
  return { ...buildExport(data), complete };
}

/** Hands the file to the browser, which saves it where downloads go (usually Pobrane). */
export function download(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** What a "save a copy" button says and does, and how the last copy went. */
export function useCopy(store: Store, t: Strings, sync: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; failed: boolean } | null>(null);
  const working = useRef(false);

  async function save() {
    // A second click while the copy is being made does nothing.
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setResult(null);
    try {
      const copy = await makeCopy(store, sync);
      download(copy.name, copy.bytes);
      const text = t.copySaved(copy.name);
      setResult({ text: copy.complete ? text : `${text} ${t.copyPartial}`, failed: false });
    } catch {
      setResult({ text: t.copyFailed, failed: true });
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return { label: busy ? t.savingCopy : t.saveCopy, save, result };
}
