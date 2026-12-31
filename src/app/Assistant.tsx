import { Fragment } from "preact";
import { useEffect, useRef, useState, type Dispatch, type StateUpdater } from "preact/hooks";
import { dayKey, type Lang } from "../core/dates";
import { api } from "./api";
import type { Strings } from "./i18n";
import { restoreLayout, type Restored } from "./restore";
import { Button } from "./ui";

/** A tab, a project's section or a column, that a change hid while it holds notes. */
export interface Hidden {
  page: string;
  section?: string;
  column?: string;
  notes: number;
}

/** A note the assistant wrote, and what the cell held before. */
export interface WrittenNote {
  page: string;
  row: string;
  col: string;
  value: string;
  was: string;
}

export interface ChatLine {
  role: "user" | "assistant";
  text: string;
  /** Takes back the change of the layout this answer made. */
  undo?: { base: number; version: number };
  hidden?: Hidden[];
  notes?: WrittenNote[];
  /**
   * The answer was taken back, or not all of it: the layout, or some of the notes, changed
   * again since.
   */
  undone?: "ok" | "moved" | "notesMoved";
}

interface Answer {
  reply: string;
  changed: boolean;
  budget?: true;
  undo?: ChatLine["undo"];
  hidden?: Hidden[];
  notes?: WrittenNote[];
}

/** The part of the Web Speech API used here (Chrome and Edge call it webkitSpeechRecognition). */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onaudiostart: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

const SpeechRecognition = (globalThis as { webkitSpeechRecognition?: new () => Recognition })
  .webkitSpeechRecognition;

/** How long one may pause to think before listening stops by itself. */
const PAUSE = 8000;

interface Props {
  t: Strings;
  lang: Lang;
  /** A notebook of projects, whose assistant also speaks of projects. */
  projects: boolean;
  chat: ChatLine[];
  setChat: Dispatch<StateUpdater<ChatLine[]>>;
  /** Called after every answer: a change may have been saved even when the answer failed. */
  onAnswer: () => void;
  /** Writes back what the notes held before, where they still say what the assistant wrote. */
  takeBack: (notes: WrittenNote[]) => Promise<Restored>;
  onClose: () => void;
}

/**
 * A chat that changes how the notebook is built, and writes the notes it is asked to write.
 * The server lets it read the notes a question needs, and shows it a cell before it writes over it.
 */
export function Assistant({
  t,
  lang,
  projects,
  chat,
  setChat,
  onAnswer,
  takeBack,
  onClose,
}: Props) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [listening, setListening] = useState(false);
  const stopListening = useRef<(drop?: boolean) => void>(() => {});
  const undoing = useRef(false);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    log.current?.scrollTo(0, log.current.scrollHeight);
  }, [chat.length, busy, problem]);

  useEffect(() => () => stopListening.current(true), []);

  async function send() {
    const text = draft.trim();
    if (!text || busy) return;
    stopListening.current(true);
    const asked = [...chat, { role: "user" as const, text }];
    setChat(asked);
    setDraft("");
    setProblem("");
    setBusy(true);
    const now = new Date();
    let failed = t.assistantFailed;
    try {
      const res = await api("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat: asked.slice(-20).map(({ role, text }) => ({ role, text })),
          today: dayKey(now.getFullYear(), now.getMonth() + 1, now.getDate()),
        }),
      }).catch(() => null);
      if (!res) failed = navigator.onLine ? t.assistantFailed : t.assistantOffline;
      else if (res.status === 429) {
        const { error } = (await res.json().catch(() => ({}))) as { error?: string };
        failed = error === "budget" ? t.assistantBudget : t.assistantLimit;
      } else if (res.status === 403 || res.status === 503) failed = t.assistantOff;
      else if (res.ok) {
        const { reply, changed, budget, undo, hidden, notes } = (await res.json()) as Answer;
        // A change is shown even when the answer got cut off, so it can be taken back.
        if (reply || changed || notes) {
          const text = reply || (changed ? t.changedLayout : t.wroteNotes);
          setChat([...asked, { role: "assistant", text, undo, hidden, notes }]);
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
    if ((!line.undo && !line.notes) || undoing.current || busy) return;
    undoing.current = true;
    setProblem("");
    const layout: Restored = line.undo ? await restoreLayout(line.undo) : "ok";
    const notes: Restored =
      line.notes && (layout === "ok" || layout === "moved") ? await takeBack(line.notes) : "ok";
    undoing.current = false;
    const failed = [layout, notes].find((r) => r === "offline" || r === "failed");
    if (failed) {
      setProblem(failed === "offline" ? t.assistantOffline : t.assistantFailed);
    } else {
      const undone = layout === "moved" ? "moved" : notes === "moved" ? "notesMoved" : "ok";
      setChat((lines) => lines.map((l, j) => (j === i ? { ...l, undone } : l)));
    }
    onAnswer();
  }

  function listen() {
    if (listening) return stopListening.current();
    const Speech = SpeechRecognition;
    if (!Speech) return;
    let on = true;
    let begun = false;
    let text = draft.trim();
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let current: Recognition | undefined;
    const stop = (drop?: boolean) => {
      on = false;
      clearTimeout(quiet);
      // Chrome still sends the last words after a stop: once a message is sent, they must not
      // come back into the box.
      if (drop && current) current.onresult = null;
      current?.stop();
    };
    const wait = () => {
      clearTimeout(quiet);
      quiet = setTimeout(stop, PAUSE);
    };
    // Chrome stops listening at the first pause: then it listens again, until a pause is long.
    const start = () => {
      const r = new Speech();
      r.lang = lang === "pl" ? "pl-PL" : "en-GB";
      r.interimResults = true;
      const before = text;
      // The pause counts from when the microphone is on, not while Chrome asks to use it.
      r.onaudiostart = () => {
        if (begun || !on) return;
        begun = true;
        wait();
      };
      r.onresult = (event) => {
        begun = true;
        if (on) wait();
        const said = Array.from(event.results, (result) => result[0].transcript)
          .join("")
          .trim();
        text = before && said ? `${before} ${said}` : before || said;
        setDraft(text);
      };
      r.onerror = (event) => {
        if (event.error === "no-speech" || event.error === "aborted") return;
        on = false;
        const blocked = event.error === "not-allowed" || event.error === "service-not-allowed";
        setProblem(blocked ? t.micBlocked : t.micFailed);
      };
      r.onend = () => {
        // Only once the microphone was on: without it, listening again would never end.
        if (on && begun) return start();
        clearTimeout(quiet);
        setListening(false);
      };
      current = r;
      r.start();
    };
    stopListening.current = stop;
    setProblem("");
    setListening(true);
    start();
  }

  return (
    <aside class="panel assistant" aria-label={t.assistant}>
      <div class="panel-head">
        <h2>{t.assistant}</h2>
        <Button onClick={onClose}>{t.close}</Button>
      </div>
      <div class="panel-log" ref={log}>
        <p>{projects ? t.assistantIntroProjects : t.assistantIntro}</p>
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
            {(line.undo || line.notes) && !line.undone && (
              <Button onClick={() => void undo(i)}>{t.undoChange}</Button>
            )}
            {line.undone && (
              <p class="notice">
                {line.undone === "ok"
                  ? t.undone
                  : line.undone === "moved"
                    ? t.undoMoved
                    : t.notesMoved}
              </p>
            )}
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
