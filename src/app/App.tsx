import type { ComponentChildren } from "preact";
import {
  useEffect,
  useErrorBoundary,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import type { Lang } from "../core/dates";
import type { Day } from "../core/days";
import { hasDesk, numbersOf, type Page } from "../core/layout";
import { momentText } from "../core/place";
import { cellYear } from "../core/sheet";
import { Assistant, type WrittenNote } from "./Assistant";
import { keepChat, keptChat } from "./chat";
import { useCopy } from "./copy";
import { History } from "./History";
import { STRINGS, type Strings } from "./i18n";
import { useInstallButton } from "./install";
import { inviteCode, withoutInvite } from "./invite";
import { setLook } from "./look";
import type { Restored } from "./restore";
import { switchAccount, type Store, type User } from "./store";
import { Syncer, type SyncState } from "./sync";
import { Tables } from "./Tables";
import { Button } from "./ui";
import { DaysView } from "./views/DaysView";
import { ItemsView } from "./views/ItemsView";
import { LedgerView } from "./views/LedgerView";
import { ListView } from "./views/ListView";
import { MonthsView } from "./views/MonthsView";
import type { ViewProps } from "./views/props";

/** `store` is null on a device where nobody has signed in yet. */
export function App({ store }: { store: Store | null }) {
  // boot.js may have painted the page for the notebook shown last.
  useLayoutEffect(() => {
    if (!store) setLook(false);
  }, [store]);
  if (store) return <Notebook store={store} />;
  const lang = browserLang();
  return <SignIn store={null} t={STRINGS[lang]} lang={lang} onDone={() => null} />;
}

/** What opens beside the notes: in a notebook of projects, its share links too. */
type Panel = "assistant" | "history" | "share" | "clockify";

function Notebook({ store }: { store: Store }) {
  const [, redraw] = useState(0);
  const [syncState, setSyncState] = useState<SyncState>("ok");
  const [signingIn, setSigningIn] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  // Changing the tables or the projects by hand; this device's only, never saved.
  const [building, setBuilding] = useState(false);
  // The talk with the assistant, kept on this device: it is there again after a reload.
  const [chat, setChat] = useState(() => keptChat(store.user?.id));
  /** Choosing again what the notebook starts with, while it is still empty. */
  const [again, setAgain] = useState(false);
  const [chooseLang, setChooseLang] = useState<Lang>(browserLang);
  const syncer = useMemo(() => new Syncer(store, setSyncState), [store]);
  const today = useToday();
  const month = useMonthShown(today);
  const hash = useHash();
  const others = useOthersWaiting(store);
  const installer = useInstallButton();
  // A question waiting for its answer and a layout being changed are only on this screen: a new
  // version does not start by itself over them, nor while the assistant is open.
  const held = useRef(false);
  held.current = panel === "assistant" || chat.at(-1)?.role === "user" || building;
  const newVersion = useNewVersion(store, held);
  // Without a service worker (a page opened past it, say) a reload alone gets the new version.
  const refreshable =
    newVersion.ready || (syncState === "update" && !navigator.serviceWorker?.controller);

  const layout = store.layout;
  const lang: Lang = layout?.lang ?? browserLang();
  const numbers = layout ? numbersOf(layout) : lang;
  const t = STRINGS[lang];
  // "#thesis/findings": a project's tab, and the section of it that is shown alone.
  const slash = hash.indexOf("/");
  const pageId = slash < 0 ? hash : hash.slice(0, slash);
  const page =
    layout?.pages.find((p) => p.id === pageId && !(p.kind === "project" && p.hidden)) ??
    layout?.pages[0];
  const choosing = again || (!layout && syncState === "choose");
  // A notebook of projects: its look and its screens come with the modern code.
  const modern = !!store.user && !signingIn && !!layout && hasDesk(layout);
  const screens = useModern(choosing || modern);
  const Modern = modern ? screens.loaded : null;

  const toggle = (name: Panel) => setPanel(panel === name ? null : name);
  const startAgain = () => {
    setChooseLang(lang);
    setAgain(true);
    setPanel(null);
  };

  useEffect(() => store.subscribe(() => redraw((n) => n + 1)), [store]);

  useEffect(() => keepChat(store.user?.id, chat), [chat]);

  // Before the page is drawn, so it never shows in the other look.
  useLayoutEffect(() => setLook(modern), [modern]);

  useEffect(() => {
    if (!store.user) return;
    // Notes may wait here for weeks without internet: ask the browser never to clear them.
    void navigator.storage?.persist?.();
    store.onEdit = () => syncer.soon();
    void syncer.run();
    // The account may have changed on the server (the assistant switched on, say).
    void fetch("/api/me")
      .then(async (res) => {
        if (!res.ok) return;
        const { user } = (await res.json()) as { user: User };
        if (user.id === store.user?.id) await store.setUser(user);
      })
      .catch(() => null);
    const again = () => {
      if (document.visibilityState === "visible") void syncer.run();
    };
    // Hidden may mean closing: what was just typed goes out in a request that outlives the page.
    const shown = () => (document.visibilityState === "hidden" ? void syncer.flush() : again());
    // Every minute as well, but like after an edit, once typing pauses: a text sent half typed
    // could arrive late enough to win over the finished one.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") syncer.soon();
    }, 60_000);
    addEventListener("online", again);
    document.addEventListener("visibilitychange", shown);
    return () => {
      store.onEdit = null;
      clearInterval(timer);
      removeEventListener("online", again);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [store.user?.id]);

  useEffect(() => {
    // Lets the browser fetch the new version now, so it starts when the app is opened again.
    if (syncState === "update") {
      void navigator.serviceWorker
        ?.getRegistration()
        .then((r) => r?.update())
        .catch(() => null);
    }
  }, [syncState]);

  useEffect(() => {
    document.documentElement.style.fontSize = `${layout?.fontSize ?? 20}px`;
    document.documentElement.lang = lang;
    document.title = page ? `${page.title} · ${t.appName}` : t.appTitle;
  }, [layout?.fontSize, lang, page?.title]);

  /**
   * Takes back notes the assistant wrote: each cell that still says what it wrote gets its
   * earlier text again, as a new edit, so both stay in the history.
   */
  async function takeBack(notes: WrittenNote[]): Promise<Restored> {
    // The assistant's notes reach this device by sync, so it must have them before comparing.
    await syncer.run();
    if (syncer.state !== "ok") return syncer.state === "offline" ? "offline" : "failed";
    await store.loadYears([...new Set(notes.map((n) => cellYear(n.row, n.col)))]);
    let moved = false;
    for (const n of notes) {
      if (store.sheet.get(n.page, n.row, n.col) === n.value) store.set(n.page, n.row, n.col, n.was);
      else moved = true;
    }
    return moved ? "moved" : "ok";
  }

  if (!store.user || signingIn) {
    return <SignIn store={store} t={t} lang={lang} onDone={() => setSigningIn(false)} />;
  }

  if ((choosing || modern) && !screens.loaded) {
    return <p class="loading">{screens.failed ? t.notLoaded : t.loading}</p>;
  }

  if (choosing && screens.loaded) {
    const { Choose } = screens.loaded;
    return (
      <Choose
        lang={chooseLang}
        setLang={setChooseLang}
        again={again}
        onChoose={async (chosen, rows) => {
          await syncer.saveLayout(chosen, rows, true);
          setAgain(false);
        }}
        onBack={() => setAgain(false)}
      />
    );
  }

  return (
    <>
      {layout && Modern && (
        <Modern.Rail
          pages={layout.pages.filter((p) => !(p.kind === "project" && p.hidden))}
          current={page}
          t={t}
          menu={async () => [
            { label: t.history, pressed: panel === "history", onClick: () => toggle("history") },
            ...(store.user?.ai
              ? [
                  {
                    label: t.assistant,
                    pressed: panel === "assistant",
                    onClick: () => toggle("assistant"),
                  },
                ]
              : []),
            { label: t.shareLinks, pressed: panel === "share", onClick: () => toggle("share") },
            { label: t.clockify, pressed: panel === "clockify", onClick: () => toggle("clockify") },
            { label: t.editStructure, pressed: building, onClick: () => setBuilding(!building) },
            ...((await store.holdsNotes()) ? [] : [{ label: t.startAgain, onClick: startAgain }]),
            ...(installer.shown
              ? [{ label: t.installApp, pressed: installer.pressed, onClick: installer.press }]
              : []),
          ]}
        />
      )}
      {layout && !Modern && (
        <nav class="tabs">
          {layout.pages.map((p) => (
            <a
              key={p.id}
              href={`#${encodeURIComponent(p.id)}`}
              class={p === page ? "active" : undefined}
              aria-current={p === page ? "page" : undefined}
            >
              {p.title}
            </a>
          ))}
          <span class="tools">
            <Button
              pressed={panel === "history"}
              onClick={() => setPanel(panel === "history" ? null : "history")}
            >
              {t.history}
            </Button>
            {store.user.ai ? (
              <Button
                pressed={panel === "assistant"}
                onClick={() => setPanel(panel === "assistant" ? null : "assistant")}
              >
                {t.assistant}
              </Button>
            ) : (
              <Button pressed={building} onClick={() => setBuilding(!building)}>
                {t.editTablesShort}
              </Button>
            )}
            {installer.shown && (
              <Button pressed={installer.pressed} onClick={installer.press}>
                {t.installApp}
              </Button>
            )}
          </span>
        </nav>
      )}
      {installer.steps && <p class="status">{t.installSteps}</p>}
      {((syncState !== "ok" && syncState !== "choose") ||
        store.notSaved ||
        others.length > 0 ||
        newVersion.ready) && (
        <Status
          store={store}
          t={t}
          lang={lang}
          state={syncState}
          others={others}
          newVersion={newVersion.ready}
          refresh={refreshable ? newVersion.refresh : undefined}
          sync={() => syncer.run()}
          onSignIn={() => setSigningIn(true)}
        />
      )}
      <div class="main">
        {!layout ? (
          <p class="loading">{t.loading}</p>
        ) : (
          page &&
          (Modern ? (
            <Safe key={page.id} page={page} t={t}>
              <Modern.ModernPage
                page={page}
                only={slash < 0 ? undefined : hash.slice(slash + 1)}
                store={store}
                lang={lang}
                numbers={numbers}
                today={today}
                t={t}
                saveLayout={(next) => syncer.saveLayout(next)}
                building={building}
                onDone={() => setBuilding(false)}
              />
            </Safe>
          ) : building ? (
            <Tables
              key={page.id}
              page={page}
              store={store}
              t={t}
              saveLayout={(next) => syncer.saveLayout(next)}
              open={(id) => (location.hash = encodeURIComponent(id))}
              onDone={() => setBuilding(false)}
            />
          ) : (
            <SafePage
              key={`${page.id}:${month}`}
              page={page}
              store={store}
              lang={lang}
              numbers={numbers}
              today={today}
              t={t}
            />
          ))
        )}
        {panel === "assistant" && (
          <Assistant
            t={t}
            lang={lang}
            projects={modern}
            chat={chat}
            setChat={setChat}
            onAnswer={() => void syncer.run()}
            takeBack={takeBack}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === "share" && Modern && layout && (
          <Modern.ShareLinks
            layout={layout}
            current={page}
            t={t}
            lang={lang}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === "clockify" && Modern && (
          <Modern.ClockifyPanel t={t} lang={lang} onClose={() => setPanel(null)} />
        )}
        {panel === "history" && (
          <History
            store={store}
            t={t}
            lang={lang}
            sync={() => syncer.run()}
            onClose={() => setPanel(null)}
            onStartAgain={startAgain}
            saveLayout={(next) => syncer.saveLayout(next)}
            onBuild={
              Modern
                ? undefined
                : () => {
                    setPanel(null);
                    setBuilding(true);
                  }
            }
          />
        )}
      </div>
    </>
  );
}

interface StatusProps {
  store: Store;
  t: Strings;
  lang: Lang;
  state: SyncState;
  /** Other accounts whose notes wait on this device until they sign in here again. */
  others: { email: string; count: number }[];
  /** A new version of the app waits to start. */
  newVersion: boolean;
  refresh?: () => void;
  sync: () => Promise<void>;
  onSignIn: () => void;
}

/**
 * Why the notes are not on the server now, how many wait for it, and a way to keep a copy; and
 * a new version of the app, when there is one.
 */
function Status(props: StatusProps) {
  const { store, t, lang, state, others, newVersion, refresh, sync, onSignIn } = props;
  const copy = useCopy(store, t, sync);
  const waiting = store.waiting();
  const messages: Record<SyncState, string> = {
    ok: "",
    offline: t.offline,
    signedOut: t.signedOut,
    failed: t.syncFailed,
    refused: t.refused,
    update: t.update,
    limit: t.limit,
    full: t.full,
    choose: "",
  };
  return (
    <p class="status" role="status">
      {store.notSaved ? t.notSaved : messages[state]}
      {newVersion && state !== "update" && ` ${t.newVersion}`}
      {waiting && ` ${t.unsent(waiting.count, momentText(waiting.since, lang))}`}
      {others.map((other) => ` ${t.othersUnsent(other.count, other.email)}`)}
      {/* A reload would lose notes that are only on the screen. */}
      {refresh && !store.notSaved && <Button onClick={refresh}>{t.refresh}</Button>}
      {state === "signedOut" && <Button onClick={onSignIn}>{t.signIn}</Button>}
      {waiting && <Button onClick={() => void copy.save()}>{copy.label}</Button>}
      {copy.result && ` ${copy.result.text}`}
    </p>
  );
}

/** Notes of other accounts that wait on this device; only a sign-in here changes them. */
function useOthersWaiting(store: Store) {
  const [others, setOthers] = useState<{ email: string; count: number }[]>([]);
  useEffect(() => {
    store.othersWaiting().then(setOthers, (error) => console.warn(error));
  }, [store]);
  return others;
}

/**
 * Text typed outside the notes, such as a new name: only on the screen until it is used. Notes
 * are saved as they are typed; a box that looks like one but keeps its text until it is used is
 * marked "draft".
 */
function typedOutside() {
  return [
    ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"),
  ].some(
    (box) =>
      (!box.classList.contains("cell") || box.classList.contains("draft")) &&
      (box instanceof HTMLTextAreaElement || ["text", "search", "password"].includes(box.type)) &&
      box.value.trim() !== "",
  );
}

/**
 * A new version of the app. It starts by itself where no one sees it happen: as the app opens,
 * before anything is pressed, or while the app is out of sight, and only when it is the app's
 * one window. Never over what only the screen holds (see held). Otherwise "Refresh" starts it.
 */
function useNewVersion(store: Store, held: { current: boolean }) {
  const [ready, setReady] = useState(false);
  const asked = useRef(false);
  useEffect(() => {
    const workers = navigator.serviceWorker;
    if (!workers) return;
    let registration: ServiceWorkerRegistration | undefined;
    let checked = 0;
    // A few seconds after the app opens, until a key or a button is pressed.
    let opening = true;
    const opened = () => (opening = false);
    const openTimer = setTimeout(opened, 5000);
    // Notes this device failed to save are only on the screen: a reload would lose them.
    const busy = () => store.notSaved || held.current || typedOutside();
    // Another window started the new version while this one held something: it still shows the
    // version it opened with.
    let behind = false;
    // On the first visit the new worker takes the page over as well: nothing to open again then.
    let before = workers.controller;
    const changed = () => {
      // "Refresh" pressed here opens this window again unless notes failed to save.
      if (asked.current ? !store.notSaved : before && !busy()) location.reload();
      else if (before) behind = true;
      before = workers.controller;
      look();
    };
    const quietly = () => {
      if (busy() || (!opening && document.visibilityState !== "hidden")) return;
      if (behind) location.reload();
      else if (registration?.waiting && workers.controller)
        registration.waiting.postMessage("quiet");
    };
    const look = () => {
      setReady(behind || (!!registration?.waiting && !!workers.controller));
      quietly();
    };
    const found = () => registration?.installing?.addEventListener("statechange", look);
    const check = () => {
      if (!registration || Date.now() - checked < 10 * 60_000) return;
      checked = Date.now();
      registration.update().catch(() => null);
    };
    const shown = () => {
      if (document.visibilityState === "visible") check();
      else quietly();
    };
    workers.addEventListener("controllerchange", changed);
    document.addEventListener("visibilitychange", shown);
    addEventListener("keydown", opened, true);
    addEventListener("pointerdown", opened, true);
    const timer = setInterval(check, 60 * 60_000);
    void workers.ready.then((r) => {
      registration = r;
      r.addEventListener("updatefound", found);
      found();
      look();
    });
    return () => {
      workers.removeEventListener("controllerchange", changed);
      document.removeEventListener("visibilitychange", shown);
      removeEventListener("keydown", opened, true);
      removeEventListener("pointerdown", opened, true);
      clearTimeout(openTimer);
      clearInterval(timer);
      registration?.removeEventListener("updatefound", found);
    };
  }, [store]);

  const refresh = () => {
    asked.current = true;
    const workers = navigator.serviceWorker;
    void (workers?.getRegistration() ?? Promise.resolve(undefined))
      .catch(() => undefined)
      .then((registration) => {
        if (registration?.waiting) registration.waiting.postMessage("refresh");
        else location.reload();
      });
  };
  return { ready, refresh };
}

/** The modern look's code and styles, fetched only for a notebook that needs them. */
function useModern(needed: boolean) {
  const [loaded, setLoaded] = useState<typeof import("../modern") | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (needed && !loaded) void import("../modern").then(setLoaded, () => setFailed(true));
  }, [needed]);
  return { loaded, failed };
}

/** A tab that cannot be drawn (a formula that fails, say) says so; History still works. */
function Safe({ page, t, children }: { page: Page; t: Strings; children: ComponentChildren }) {
  const [error, retry] = useErrorBoundary();
  // A layout put back from History may draw again.
  useEffect(() => {
    if (error) retry();
  }, [page]);
  return error ? <p class="broken">{t.brokenTab}</p> : <>{children}</>;
}

function SafePage(props: ViewProps<Page>) {
  return (
    <Safe page={props.page} t={props.t}>
      <PageView {...props} />
    </Safe>
  );
}

function PageView({ page, ...rest }: ViewProps<Page>) {
  switch (page.kind) {
    case "days":
      return <DaysView page={page} {...rest} />;
    case "months":
      return <MonthsView page={page} {...rest} />;
    case "items":
      return <ItemsView page={page} {...rest} />;
    case "ledger":
      return <LedgerView page={page} {...rest} />;
    case "list":
      return <ListView page={page} {...rest} />;
  }
}

interface GoogleId {
  initialize(options: {
    client_id: string;
    callback: (response: { credential: string }) => void;
    ux_mode?: "popup" | "redirect";
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

function loadGoogle(): Promise<GoogleId> {
  return new Promise((resolve, reject) => {
    if (window.google) return resolve(window.google.accounts.id);
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => (window.google ? resolve(window.google.accounts.id) : reject());
    script.onerror = () => reject();
    document.head.append(script);
  });
}

const post = (url: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

interface SignInProps {
  store: Store | null;
  t: Strings;
  lang: Lang;
  onDone: () => void;
}

/** Google sign-in. A first sign-in needs an invite link (#invite=...). */
function SignIn({ store, t, lang, onDone }: SignInProps) {
  const button = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState(t.loading);
  // The page could not get ready (no server, or no Google button): a reload tries again.
  const [failed, setFailed] = useState(false);
  const installer = useInstallButton();

  async function signedIn(user: User) {
    const leaveInvite = () => {
      const address = withoutInvite(location);
      if (address !== null) history.replaceState(null, "", address);
    };
    if (store?.user?.id === user.id) {
      await store.setUser(user);
      leaveInvite();
      return onDone();
    }
    // Every account keeps its notes in a database of its own on this device, so the notes of
    // whoever used it before stay as they are, sent or not, until that person signs in again.
    try {
      await switchAccount(user);
    } catch {
      return setMessage(t.noStorage);
    }
    leaveInvite();
    location.reload();
  }

  async function login(credential: string) {
    setMessage(t.loading);
    const invite = inviteCode(location);
    const res = await post("/api/login", { credential, invite }).catch(() => null);
    if (!res) return setMessage(t.offline);
    if (res.status === 403) {
      const { error } = (await res.json().catch(() => ({}))) as { error?: string };
      return setMessage(error === "google account" ? t.otherGoogle : t.inviteNeeded);
    }
    if (!res.ok) return setMessage(t.loginFailed);
    await signedIn(((await res.json()) as { user: User }).user);
  }

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await fetch("/api/me").catch(() => null);
      if (!live) return;
      if (res?.ok) return signedIn(((await res.json()) as { user: User }).user);
      if (!res) {
        setFailed(true);
        return setMessage(t.offline);
      }
      const { clientId } = (await res.json().catch(() => ({}))) as { clientId?: string };
      const google = clientId ? await loadGoogle().catch(() => null) : null;
      if (!live) return;
      if (!google || !button.current) {
        setFailed(true);
        return setMessage(t.loginFailed);
      }
      google.initialize({
        client_id: clientId!,
        callback: (response) => void login(response.credential),
        ux_mode: "popup",
      });
      google.renderButton(button.current, {
        theme: "outline",
        size: "large",
        text: "signin_with",
        shape: "rectangular",
        locale: lang,
        width: 300,
      });
      setMessage((shown) => (shown === t.loading ? "" : shown));
    })();
    return () => {
      live = false;
    };
  }, []);

  return (
    <main class="signin">
      <WeekPicture />
      <h1>{t.appName}</h1>
      <p>{t.about}</p>
      <p>{inviteCode(location) === undefined ? t.signInText : t.signInInvited}</p>
      <div class="google" ref={button} />
      {installer.shown && (
        <button
          type="button"
          class="install"
          aria-pressed={installer.pressed}
          onClick={installer.press}
        >
          {t.installApp}
        </button>
      )}
      {installer.steps && <p class="install-steps">{t.installSteps}</p>}
      {message && <p class="message">{message}</p>}
      {failed && (
        <button type="button" class="again" onClick={() => location.reload()}>
          {t.tryAgain}
        </button>
      )}
      <p class="privacy">
        <a href={t.privacyPage}>{t.privacy}</a>
      </p>
    </main>
  );
}

/** The sign-in page's picture: a week of hours as the desk shows it, today's in yellow. */
function WeekPicture() {
  const today = (new Date().getDay() + 6) % 7;
  return (
    <div class="week-picture" aria-hidden="true">
      {[55, 80, 35, 90, 65, 25, 45].map((height, i) => (
        <span
          key={i}
          class={i === today ? "today" : undefined}
          style={{ "--h": `${height}%`, "--i": String(i) }}
        />
      ))}
    </div>
  );
}

/** Today's date, which moves on at midnight even if the app stays open. */
function useToday(): Day {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const check = () =>
      setNow((prev) => (prev.toDateString() === new Date().toDateString() ? prev : new Date()));
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = setTimeout(check, midnight.getTime() - now.getTime() + 1000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [now]);
  return useMemo(
    () => ({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }),
    [now],
  );
}

/**
 * The month a table opens on. A new month opens it again, so that one left open overnight
 * shows the new month and year; not under someone typing, though: a minute after the last key.
 */
function useMonthShown(today: Day): string {
  const month = `${today.year}-${today.month}`;
  const [shown, setShown] = useState(month);
  const typed = useRef(0);
  useEffect(() => {
    const note = () => (typed.current = Date.now());
    document.addEventListener("input", note);
    return () => document.removeEventListener("input", note);
  }, []);
  useEffect(() => {
    if (shown === month) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const moveOn = () => {
      const wait = typed.current + 60_000 - Date.now();
      if (wait <= 0) setShown(month);
      else timer = setTimeout(moveOn, wait);
    };
    moveOn();
    return () => clearTimeout(timer);
  }, [month, shown]);
  return shown;
}

function browserLang(): Lang {
  return navigator.language.startsWith("pl") ? "pl" : "en";
}

function useHash(): string {
  const read = () => {
    try {
      return decodeURIComponent(location.hash.slice(1));
    } catch {
      // A broken address ("#%") opens the first tab.
      return "";
    }
  };
  const [hash, setHash] = useState(read);
  useEffect(() => {
    const changed = () => setHash(read());
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  return hash;
}
