import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Lang } from "../core/dates";
import type { Day } from "../core/days";
import { starterLayout, type Page } from "../core/layout";
import { momentText } from "../core/place";
import { cellYear } from "../core/sheet";
import { Assistant, type ChatLine, type WrittenNote } from "./Assistant";
import { useCopy } from "./copy";
import { History } from "./History";
import { STRINGS, type Strings } from "./i18n";
import type { Restored } from "./restore";
import { switchAccount, type Store, type User } from "./store";
import { Syncer, type SyncState } from "./sync";
import { Button } from "./ui";
import { DaysView } from "./views/DaysView";
import { ItemsView } from "./views/ItemsView";
import { LedgerView } from "./views/LedgerView";
import { ListView } from "./views/ListView";
import { MonthsView } from "./views/MonthsView";
import type { ViewProps } from "./views/props";

/** `store` is null on a device where nobody has signed in yet. */
export function App({ store }: { store: Store | null }) {
  if (store) return <Notebook store={store} />;
  const lang = browserLang();
  return <SignIn store={null} t={STRINGS[lang]} lang={lang} onDone={() => null} />;
}

function Notebook({ store }: { store: Store }) {
  const [, redraw] = useState(0);
  const [syncState, setSyncState] = useState<SyncState>("ok");
  const [signingIn, setSigningIn] = useState(false);
  const [panel, setPanel] = useState<"assistant" | "history" | null>(null);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const syncer = useMemo(
    () => new Syncer(store, setSyncState, () => starterLayout(browserLang())),
    [store],
  );
  const today = useToday();
  const hash = useHash();

  const layout = store.layout;
  const lang: Lang = layout?.lang ?? browserLang();
  const t = STRINGS[lang];
  const page = layout?.pages.find((p) => p.id === hash) ?? layout?.pages[0];

  useEffect(() => store.subscribe(() => redraw((n) => n + 1)), [store]);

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
    const timer = setInterval(again, 60_000);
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
    document.title = page ? `${page.title} · ${t.appName}` : t.appName;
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

  return (
    <>
      {layout && (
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
            {store.user.ai && (
              <Button
                pressed={panel === "assistant"}
                onClick={() => setPanel(panel === "assistant" ? null : "assistant")}
              >
                {t.assistant}
              </Button>
            )}
          </span>
        </nav>
      )}
      {(syncState !== "ok" || store.notSaved) && (
        <Status
          store={store}
          t={t}
          lang={lang}
          state={syncState}
          sync={() => syncer.run()}
          onSignIn={() => setSigningIn(true)}
        />
      )}
      <div class="main">
        {!layout ? (
          <p class="loading">{t.loading}</p>
        ) : (
          page && (
            <PageView key={page.id} page={page} store={store} lang={lang} today={today} t={t} />
          )
        )}
        {panel === "assistant" && (
          <Assistant
            t={t}
            lang={lang}
            chat={chat}
            setChat={setChat}
            onAnswer={() => void syncer.run()}
            takeBack={takeBack}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === "history" && (
          <History
            store={store}
            t={t}
            lang={lang}
            sync={() => syncer.run()}
            onClose={() => setPanel(null)}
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
  sync: () => Promise<void>;
  onSignIn: () => void;
}

/** Why the notes are not on the server now, how many wait for it, and a way to keep a copy. */
function Status({ store, t, lang, state, sync, onSignIn }: StatusProps) {
  const copy = useCopy(store, t, sync);
  const waiting = store.waiting();
  return (
    <p class="status" role="status">
      {store.notSaved
        ? t.notSaved
        : state === "offline"
          ? t.offline
          : state === "failed"
            ? t.syncFailed
            : state === "refused"
              ? t.refused
              : state === "update"
                ? t.update
                : t.signedOut}
      {waiting && ` ${t.unsent(waiting.count, momentText(waiting.since, lang))}`}
      {state === "signedOut" && <Button onClick={onSignIn}>{t.signIn}</Button>}
      {waiting && <Button onClick={() => void copy.save()}>{copy.label}</Button>}
      {copy.result && ` ${copy.result.text}`}
    </p>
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

/** Google sign-in. A first sign-in needs an invite link (?invite=...). */
function SignIn({ store, t, lang, onDone }: SignInProps) {
  const button = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState(t.loading);

  async function signedIn(user: User) {
    const withoutInvite = () => {
      if (location.search) history.replaceState(null, "", location.pathname + location.hash);
    };
    if (store?.user?.id === user.id) {
      await store.setUser(user);
      withoutInvite();
      return onDone();
    }
    // Every account keeps its notes in a database of its own on this device, so the notes of
    // whoever used it before stay as they are, sent or not, until that person signs in again.
    try {
      await switchAccount(user);
    } catch {
      return setMessage(t.noStorage);
    }
    withoutInvite();
    location.reload();
  }

  async function login(credential: string) {
    setMessage(t.loading);
    const invite = new URLSearchParams(location.search).get("invite") ?? undefined;
    const res = await post("/api/login", { credential, invite }).catch(() => null);
    if (!res) return setMessage(t.offline);
    if (res.status === 403) return setMessage(t.inviteNeeded);
    if (!res.ok) return setMessage(t.loginFailed);
    await signedIn(((await res.json()) as { user: User }).user);
  }

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await fetch("/api/me").catch(() => null);
      if (!live) return;
      if (res?.ok) return signedIn(((await res.json()) as { user: User }).user);
      if (!res) return setMessage(t.offline);
      const { clientId } = (await res.json().catch(() => ({}))) as { clientId?: string };
      const google = clientId ? await loadGoogle().catch(() => null) : null;
      if (!live) return;
      if (!google || !button.current) return setMessage(t.loginFailed);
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
      <h1>{t.appName}</h1>
      <p>{t.signInText}</p>
      <div class="google" ref={button} />
      {message && <p class="message">{message}</p>}
    </main>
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

function browserLang(): Lang {
  return navigator.language.startsWith("pl") ? "pl" : "en";
}

function useHash(): string {
  const read = () => decodeURIComponent(location.hash.slice(1));
  const [hash, setHash] = useState(read);
  useEffect(() => {
    const changed = () => setHash(read());
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  return hash;
}
