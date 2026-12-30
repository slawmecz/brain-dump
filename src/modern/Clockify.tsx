import { useEffect, useState } from "preact/hooks";
import { api } from "../app/api";
import type { Strings } from "../app/i18n";
import { Button } from "../app/ui";
import { shortDate, type Lang } from "../core/dates";

/** What the app may know of the account's Clockify: never the key. */
export type ClockifyState =
  { connected: false } | { connected: true; name: string; checked: number; problem: string };

export interface ClockifyProject {
  id: string;
  name: string;
}

export interface ClockifyProps {
  t: Strings;
  lang: Lang;
  onClose: () => void;
}

const send = (url: string, body: object) =>
  api(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);

export async function clockifyState(): Promise<ClockifyState | null> {
  const res = await api("/api/clockify").catch(() => null);
  return res?.ok ? ((await res.json()) as ClockifyState) : null;
}

/** The projects of the connected Clockify workspace, or null when they can't be had now. */
export async function clockifyProjects(): Promise<ClockifyProject[] | null> {
  const res = await api("/api/clockify/projects").catch(() => null);
  return res?.ok ? ((await res.json()) as { projects: ClockifyProject[] }).projects : null;
}

/** Connecting Clockify: the key goes to the server once, and the panel shows only the name. */
export function ClockifyPanel({ t, lang, onClose }: ClockifyProps) {
  const [state, setState] = useState<ClockifyState | null>(null);
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  const failed = (res: Response | null) =>
    setProblem(res || navigator.onLine ? t.structureFailed : t.clockifyOffline);

  async function load() {
    const found = await clockifyState();
    if (found) setState(found);
    else setProblem(navigator.onLine ? t.structureFailed : t.clockifyOffline);
  }

  useEffect(() => void load(), []);

  async function run(job: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      await job();
    } finally {
      setBusy(false);
    }
  }

  const connect = () =>
    run(async () => {
      const res = await send("/api/clockify", { key: key.trim() });
      if (!res?.ok) {
        const answer = (await res?.json().catch(() => null)) as { error?: string } | null;
        const why = t.clockifyProblem[answer?.error ?? ""];
        return why ? setProblem(why) : failed(res);
      }
      setKey("");
      await load();
    });

  const disconnect = () =>
    run(async () => {
      const res = await send("/api/clockify/off", {});
      if (!res?.ok) return failed(res);
      setAsking(false);
      await load();
    });

  const when = (time: number) => {
    const at = new Date(time);
    const clock = `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
    return `${shortDate(time, lang, new Date().getFullYear())}, ${clock}`;
  };

  return (
    <aside class="panel clockify" aria-label={t.clockify}>
      <div class="panel-head">
        <h2>{t.clockify}</h2>
        <Button onClick={onClose}>{t.close}</Button>
      </div>
      <div class="panel-log">
        {state?.connected === false && (
          <>
            <p>{t.clockifyText}</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (key.trim()) void connect();
              }}
            >
              <label>
                {t.clockifyKey}
                <input
                  type="password"
                  value={key}
                  autoComplete="off"
                  spellcheck={false}
                  onInput={(e) => setKey(e.currentTarget.value)}
                />
              </label>
              <button type="submit" disabled={busy || !key.trim()}>
                {t.clockifyConnect}
              </button>
            </form>
          </>
        )}
        {state?.connected && (
          <>
            <p role="status">{t.clockifyConnected(state.name)}</p>
            <p>{t.clockifyHowTo}</p>
            {state.checked > 0 && <p>{t.clockifyChecked(when(state.checked))}</p>}
            {state.problem && (
              <p class="problem" role="alert">
                {t.clockifyProblem[state.problem] ?? t.structureFailed}
              </p>
            )}
            {asking ? (
              <div class="asked">
                <p>{t.clockifyOffText}</p>
                <button type="button" disabled={busy} onClick={() => void disconnect()}>
                  {t.clockifyOff}
                </button>{" "}
                <button type="button" onClick={() => setAsking(false)}>
                  {t.cancel}
                </button>
              </div>
            ) : (
              <Button onClick={() => setAsking(true)}>{t.clockifyOff}</Button>
            )}
          </>
        )}
        {problem && (
          <p class="problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    </aside>
  );
}
