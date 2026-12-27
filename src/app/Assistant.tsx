import { useEffect, useRef, useState } from "preact/hooks";
import type { Lang } from "../core/dates";
import type { Strings } from "./i18n";
import { Button } from "./ui";

export interface ChatLine {
  role: "user" | "assistant";
  text: string;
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
  setChat: (chat: ChatLine[]) => void;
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
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat: asked.slice(-20) }),
      }).catch(() => null);
      if (!res) failed = navigator.onLine ? t.assistantFailed : t.assistantOffline;
      else if (res.status === 429) {
        const { error } = (await res.json().catch(() => ({}))) as { error?: string };
        failed = error === "budget" ? t.assistantBudget : t.assistantLimit;
      } else if (res.status === 403 || res.status === 503) failed = t.assistantOff;
      else if (res.ok) {
        const { reply, budget } = (await res.json()) as { reply: string; budget?: true };
        if (reply) return setChat([...asked, { role: "assistant", text: reply }]);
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
    <aside class="assistant" aria-label={t.assistant}>
      <div class="assistant-head">
        <h2>{t.assistant}</h2>
        <Button onClick={onClose}>{t.close}</Button>
      </div>
      <div class="assistant-log" ref={log}>
        <p>{t.assistantIntro}</p>
        {chat.map((line, i) => (
          <p key={i} class={line.role === "user" ? "asked" : "answered"}>
            <b>{line.role === "user" ? t.you : t.assistant}:</b> {line.text}
          </p>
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
        <div class="assistant-buttons">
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
