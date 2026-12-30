import { useEffect, useRef, useState } from "preact/hooks";
import type { Lang } from "../core/dates";
import { checkLayout, hasDesk, type Layout } from "../core/layout";
import { cellPlace, layoutChanges, momentText, sameLayout } from "../core/place";
import { cellYear } from "../core/sheet";
import { api } from "./api";
import { useCopy } from "./copy";
import type { Strings } from "./i18n";
import { restoreLayout } from "./restore";
import { forgetAccount, type Store } from "./store";
import { Button } from "./ui";

// When this version of the app was built (see vite.config.ts).
declare const __BUILT__: string;

/** A value as the server lists it: long ones are cut, and read whole by their id. */
interface Shown {
  id: number;
  value: string;
  cut?: true;
  at: number;
}

interface Change extends Shown {
  page: string;
  row: string;
  col: string;
  seq: number;
  before: Shown | null;
}

interface Saved {
  version: number;
  at: number;
  layout: unknown;
}

interface Props {
  store: Store;
  t: Strings;
  lang: Lang;
  /** Sends what this device has not sent yet and brings what is new, layout included. */
  sync: () => Promise<void>;
  onClose: () => void;
  /** Shows the first screen again, to start with something else while nothing is written. */
  onStartAgain: () => void;
  /** Saves a changed layout on the server; false when another device changed it first. */
  saveLayout: (layout: Layout) => Promise<boolean>;
  /** In a paper notebook: changing its tables by hand. */
  onBuild?: () => void;
}

/** The JSON the server sends, or null when it could not be reached or said no. */
async function get<T>(url: string): Promise<T | null> {
  const res = await api(url).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

const readable = (saved: Saved | null): Layout | null => {
  const checked = saved && checkLayout(saved.layout);
  return checked?.ok ? checked.layout : null;
};

/**
 * What changed lately in the notes and in the layout, newest first, and a way back to what was
 * there before. Going back only adds a new version: the one it replaces stays in the history.
 */
export function History(props: Props) {
  const { store, t, lang, sync, onClose, onStartAgain, saveLayout, onBuild } = props;
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [moreChanges, setMoreChanges] = useState(false);
  const [layouts, setLayouts] = useState<Saved[]>([]);
  const [older, setOlder] = useState<Saved | null>(null);
  const [part, setPart] = useState<"notes" | "layouts">("notes");
  const [asking, setAsking] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  const [empty, setEmpty] = useState(false);
  const [languageProblem, setLanguageProblem] = useState("");
  const [signOutProblem, setSignOutProblem] = useState("");
  const working = useRef(false);
  const copy = useCopy(store, t, sync);

  const failed = () => setProblem(navigator.onLine ? t.historyFailed : t.historyOffline);

  /** Sends what waits, ends the session, and shows the sign-in screen; the notes stay here. */
  async function signOut() {
    setSignOutProblem("");
    await sync().catch(() => undefined);
    const res = await api("/api/logout", { method: "POST" }).catch(() => null);
    if (!res?.ok) return setSignOutProblem(t.signOutOffline);
    forgetAccount();
    location.reload();
  }

  /** One thing at a time, so a double click can't bring something back twice. */
  async function act(job: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      await job();
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function withYears(list: Change[]) {
    // A cell of an older year is compared with what this device has of it.
    await store.loadYears([...new Set(list.map((c) => cellYear(c.row, c.col)))]);
    return list;
  }

  async function load() {
    setProblem("");
    setAsking(null);
    await sync();
    const [notes, saved] = await Promise.all([
      get<{ changes: Change[]; more: boolean }>("/api/changes"),
      get<{ layouts: Saved[]; older: Saved | null }>("/api/layouts"),
    ]);
    if (!notes || !saved) return failed();
    const list = await withYears(notes.changes);
    const empty = !(await store.holdsNotes());
    setChanges(list);
    setMoreChanges(notes.more);
    setLayouts(saved.layouts);
    setOlder(saved.older);
    setEmpty(empty);
  }

  useEffect(() => void act(load), []);

  const olderChanges = () =>
    act(async () => {
      const last = changes!.at(-1)!;
      const notes = await get<{ changes: Change[]; more: boolean }>(
        `/api/changes?before=${last.seq}&id=${last.id}`,
      );
      if (!notes) return failed();
      const more = await withYears(notes.changes);
      setChanges((list) => [...list!, ...more]);
      setMoreChanges(notes.more);
    });

  const olderLayouts = () =>
    act(async () => {
      const saved = await get<{ layouts: Saved[]; older: Saved | null }>(
        `/api/layouts?before=${layouts.at(-1)!.version}`,
      );
      if (!saved) return failed();
      setLayouts((list) => [...list, ...saved.layouts]);
      setOlder(saved.older);
    });

  const bringBack = (change: Change) =>
    act(async () => {
      setDone("");
      const before = change.before;
      let value = before?.value ?? "";
      if (before?.cut) {
        const whole = await get<{ value: string }>(`/api/version/${before.id}`);
        if (!whole) return failed();
        value = whole.value;
      }
      store.set(change.page, change.row, change.col, value);
      await load();
      setDone(t.noteBack);
    });

  const bringBackLayout = (version: number) =>
    act(async () => {
      setDone("");
      const restored = await restoreLayout({ base: store.layoutVersion, version });
      // Whatever the answer, the list and the layout here are brought up to date.
      await load();
      if (restored === "ok") setDone(t.layoutBack);
      else if (restored === "moved") setProblem(t.layoutMoved);
      else failed();
    });

  // Numbers already typed stay as they are: the server keeps how they are read. The button
  // waits while the list loads, as act() would drop a click then.
  const switchLanguage = () =>
    act(async () => {
      const layout = store.layout;
      if (!layout) return;
      setLanguageProblem("");
      const other: Lang = layout.lang === "pl" ? "en" : "pl";
      const saved = await saveLayout({ ...layout, lang: other }).catch(() => null);
      if (saved) await load();
      else setLanguageProblem(saved === false ? t.structureMoved : t.structureFailed);
    });

  const text = (shown: Shown | null) =>
    shown?.value ? `${shown.value}${shown.cut ? "…" : ""}` : t.empty;

  return (
    <aside class="panel history" aria-label={t.history}>
      <div class="panel-head">
        <h2>{t.history}</h2>
        <Button onClick={onClose}>{t.close}</Button>
      </div>
      <div class="panel-log">
        <p>{t.historyIntro}</p>
        <p>{t.copyIntro}</p>
        <Button onClick={() => void copy.save()}>{copy.label}</Button>
        {copy.result && (
          <p
            class={copy.result.failed ? "problem" : "done"}
            role={copy.result.failed ? "alert" : "status"}
          >
            {copy.result.text}
          </p>
        )}
        <div class="panel-buttons">
          <Button pressed={part === "notes"} onClick={() => setPart("notes")}>
            {t.historyNotes}
          </Button>
          <Button pressed={part === "layouts"} onClick={() => setPart("layouts")}>
            {t.historyLayouts}
          </Button>
        </div>
        {done && (
          <p class="done" role="status">
            {done}
          </p>
        )}
        {problem && (
          <p class="problem" role="alert">
            {problem}
          </p>
        )}
        {busy && <p class="working">{t.loading}</p>}
        {changes && part === "notes" && (
          <>
            {!changes.length && <p>{t.noChanges}</p>}
            <ul class="changes">
              {changes.map((change) => {
                const was = change.before?.value ?? "";
                const now = store.sheet.get(change.page, change.row, change.col);
                // A line a change, its place and time; a click opens what it was and is.
                return (
                  <li key={change.id}>
                    <details>
                      <summary>
                        <b>{cellPlace(store.layout, store.sheet, change, lang)}</b>{" "}
                        <span>{momentText(change.at, lang)}</span>
                      </summary>
                      <p class="value">
                        <b>{t.before}</b> {text(change.before)}
                      </p>
                      <p class="value">
                        <b>{t.after}</b> {text(change)}
                      </p>
                      {(change.before?.cut || now !== was) && (
                        <Button onClick={() => void bringBack(change)}>{t.bringBack}</Button>
                      )}
                    </details>
                  </li>
                );
              })}
            </ul>
            {moreChanges && <Button onClick={() => void olderChanges()}>{t.showOlder}</Button>}
          </>
        )}
        {changes && part === "layouts" && (
          <>
            {onBuild && (
              <div class="panel-buttons">
                <Button onClick={onBuild}>{t.editTables}</Button>
              </div>
            )}
            <ul class="changes">
              {layouts.map((saved, i) => {
                const previous = layouts[i + 1] ?? older;
                const after = readable(saved);
                const before = readable(previous);
                const lines = !previous
                  ? [t.firstLayout]
                  : after && before
                    ? layoutChanges(before, after, lang)
                    : [t.unreadable];
                const current = store.layout;
                // Tables or projects change only while the notebook is empty (as the server says).
                const kind = !!before && !!current && hasDesk(before) !== hasDesk(current);
                const back = before && current && !sameLayout(before, current) && (empty || !kind);
                return (
                  <li key={saved.version}>
                    <p>
                      <b>{momentText(saved.at, lang)}</b>
                    </p>
                    {lines.map((line, j) => (
                      <p key={j}>{line}</p>
                    ))}
                    {back && asking !== saved.version && (
                      <Button onClick={() => setAsking(saved.version)}>{t.bringBackLayout}</Button>
                    )}
                    {back && asking === saved.version && (
                      <div class="confirm">
                        <p>
                          <b>{t.layoutAsk}</b>
                        </p>
                        {layoutChanges(current, before, lang).map((line, j) => (
                          <p key={j}>{line}</p>
                        ))}
                        <p>{t.layoutSafe}</p>
                        <div class="panel-buttons">
                          <Button onClick={() => void bringBackLayout(previous!.version)}>
                            {t.yesBringBack}
                          </Button>
                          <Button onClick={() => setAsking(null)}>{t.cancel}</Button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {older && <Button onClick={() => void olderLayouts()}>{t.showOlder}</Button>}
          </>
        )}
        {empty && (
          <>
            <p>{t.startAgainText}</p>
            <Button onClick={onStartAgain}>{t.startAgain}</Button>
          </>
        )}
        <p>{t.languageText}</p>
        <Button disabled={busy} onClick={() => void switchLanguage()}>
          {t.otherLanguage}
        </Button>
        {languageProblem && (
          <p class="problem" role="alert">
            {languageProblem}
          </p>
        )}
        <p>{t.signOutText}</p>
        <Button onClick={() => void signOut()}>{t.signOut}</Button>
        {signOutProblem && (
          <p class="problem" role="alert">
            {signOutProblem}
          </p>
        )}
        <p>{t.version(momentText(Date.parse(__BUILT__), lang))}</p>
      </div>
    </aside>
  );
}
