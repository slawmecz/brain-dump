import { Fragment } from "preact";
import { useEffect, useRef, useState, type Dispatch, type StateUpdater } from "preact/hooks";
import type { Lang } from "../core/dates";
import { api } from "./api";
import type { Strings } from "./i18n";
import { restoreLayout } from "./restore";
import { Button } from "./ui";

/** A tab, a project's section or a column, that a change hid while it holds notes. */
export interface Hidden {
  page: string;
  section?: string;
  column?: string;
  notes: number;
}

export interface ChatLine {
  role: "user" | "assistant";
  text: string;
  /** Takes back the change this answer made. */
  undo?: { base: number; version: number };
  hidden?: Hidden[];
  /** The change was taken back, or could not be because the layout changed again since. */
  undone?: "ok" | "moved";
}

interface Answer {
  reply: string;
  changed: boolean;
  budget?: true;
  undo?: ChatLine["undo"];
  hidden?: Hidden[];
}

/** The part of the Web Speech API used here (Chrome and Edge call it webkitSpeechRecognition). */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

const SpeechRecognition = (globalThis as { webkitSpeechRecognition?: new () => Recognition })
  .webkitSpeechRecognition;

interface Props {
  t: Strings;
  lang: Lang;
  chat: ChatLine[];
  setChat: Dispatch<StateUpdater<ChatLine[]>>;
  /** Called after every answer: a change may have been saved even when the answer failed. */
  onAnswer: () => void;
  onClose: () => void;
}

/** A chat that changes how the notebook is built. It never sees the notes themselves. */
export function Assistant({ t, lang, chat, setChat, onAnswer, onClose }: Props) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [listening, setListening] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const undoing = useRef(false);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    log.current?.scrollTo(0, log.current.scrollHeight);
  }, [chat.length, busy, problem]);

  useEffect(() => () => recognition.current?.stop(), []);

  async function send() {
    const text = draft.trim();
    if (!text || busy) return;
    recognition.current?.stop();
    const asked = [...chat, { role: "user" as const, text }];
    setChat(asked);
    setDraft("");
    setProblem("");
    setBusy(true);
    let failed = t.assistantFailed;
    try {
      const res = await api("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat: asked.slice(-20).map(({ role, text }) => ({ role, text })) }),
      }).catch(() => null);
      if (!res) failed = navigator.onLine ? t.assistantFailed : t.assistantOffline;
      else if (res.status === 429) {
        const { error } = (await res.json().catch(() => ({}))) as { error?: string };
        failed = error === "budget" ? t.assistantBudget : t.assistantLimit;
      } else if (res.status === 403 || res.status === 503) failed = t.assistantOff;
      else if (res.ok) {
        const { reply, changed, budget, undo, hidden } = (await res.json()) as Answer;
        // A change is shown even when the answer got cut off, so it can be taken back.
        if (reply || changed) {
          setChat([...asked, { role: "assistant", text: reply || t.changedLayout, undo, hidden }]);
          if (budget) setProblem(t.assistantBudget);
          return;
        }
        failed = budget ? t.assistantBudget : t.assistantNoReply;
      }
      // No answer: the question goes back into the box, so it can be sent again.
      setChat(chat);
      setDraft(text);
      setProblem(failed);
    } finally {
      setBusy(false);
      onAnswer();
    }
  }

  async function undo(i: number) {
    const line = chat[i];
    if (!line.undo || undoing.current || busy) return;
    undoing.current = true;
    setProblem("");
    const restored = await restoreLayout(line.undo);
    undoing.current = false;
    if (restored === "ok" || restored === "moved") {
      setChat((lines) => lines.map((l, j) => (j === i ? { ...l, undone: restored } : l)));
    } else {
      setProblem(restored === "offline" ? t.assistantOffline : t.assistantFailed);
    }
    onAnswer();
  }

  function listen() {
    if (listening) return recognition.current?.stop();
    if (!SpeechRecognition) return;
    const r = new SpeechRecognition();
    r.lang = lang === "pl" ? "pl-PL" : "en-GB";
    r.interimResults = true;
    const before = draft.trim();
    r.onresult = (event) => {
      const said = Array.from(event.results, (result) => result[0].transcript).join("");
      setDraft(before ? `${before} ${said}` : said);
    };
    r.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setProblem(t.micBlocked);
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        setProblem(t.micFailed);
      }
    };
    r.onend = () => setListening(false);
    recognition.current = r;
    setProblem("");
    setListening(true);
    r.start();
  }

  return (
    <aside class="panel assistant" aria-label={t.assistant}>
      <div class="panel-head">
        <h2>{t.assistant}</h2>
        <Button onClick={onClose}>{t.close}</Button>
      </div>
      <div class="panel-log" ref={log}>
        <p>{t.assistantIntro}</p>
        {chat.map((line, i) => (
          <Fragment key={i}>
            <p class={line.role === "user" ? "asked" : "answered"}>
              <b>{line.role === "user" ? t.you : t.assistant}:</b> {line.text}
            </p>
            {line.undone !== "ok" &&
              line.hidden?.map((h, j) => (
                <p key={j} class="notice">
                  {t.hiddenNotes(h)}
                </p>
              ))}
            {line.undo && !line.undone && (
              <Button onClick={() => void undo(i)}>{t.undoChange}</Button>
            )}
            {line.undone && <p class="notice">{line.undone === "ok" ? t.undone : t.undoMoved}</p>}
          </Fragment>
        ))}
        {busy && <p class="working">{t.assistantWorking}</p>}
        {problem && (
          <p class="problem" role="alert">
            {problem}
          </p>
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label for="ask">{t.yourMessage}</label>
        <textarea
          id="ask"
          rows={3}
          value={draft}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div class="panel-buttons">
          <button type="submit" disabled={busy || !draft.trim()}>
            {t.send}
          </button>
          {SpeechRecognition && (
            <Button onClick={listen} pressed={listening}>
              {listening ? t.listening : t.speak}
            </Button>
          )}
        </div>
      </form>
    </aside>
  );
}
