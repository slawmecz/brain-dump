import { useEffect, useState } from "preact/hooks";
import { api } from "../app/api";
import type { Strings } from "../app/i18n";
import { Button } from "../app/ui";
import { shortDate, type Lang } from "../core/dates";
import type { Layout, Page } from "../core/layout";

interface Link {
  id: string;
  page: string;
  label: string;
  made: number;
  revoked: number | null;
  /** The last day (UTC) it was opened, "" before the first time. */
  opened: string;
}

export interface ShareLinksProps {
  layout: Layout;
  /** The tab shown now: a project is offered first. */
  current: Page | undefined;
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

/** The links to the account's projects: make one for someone, see them, switch one off. */
export function ShareLinks({ layout, current, t, lang, onClose }: ShareLinksProps) {
  const projects = layout.pages.filter((p) => p.kind === "project" && !p.hidden);
  const shown = projects.some((p) => p.id === current?.id) ? current!.id : projects[0]?.id;
  const [page, setPage] = useState(shown ?? "");
  const [label, setLabel] = useState("");
  const [links, setLinks] = useState<Link[] | null>(null);
  /** The link just made, the only time its address is known. */
  const [made, setMade] = useState<{ label: string; address: string } | null>(null);
  const [copied, setCopied] = useState(false);
  /** The link asked about before it is switched off. */
  const [asking, setAsking] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const failed = (res: Response | null) =>
    setProblem(res || navigator.onLine ? t.structureFailed : t.linksOffline);

  async function load() {
    const res = await api("/api/share-links").catch(() => null);
    if (!res?.ok) return failed(res);
    setLinks(((await res.json()) as { links: Link[] }).links);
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

  const make = () =>
    run(async () => {
      setMade(null);
      setCopied(false);
      const res = await send("/api/share-links", { page, label: label.trim() });
      if (!res?.ok) {
        const answer = (await res?.json().catch(() => null)) as { error?: string } | null;
        return answer?.error === "too many" ? setProblem(t.tooManyLinks) : failed(res);
      }
      const { key, link } = (await res.json()) as { key: string; link: Link };
      setMade({ label: link.label, address: `${location.origin}/share#${key}` });
      setLabel("");
      await load();
    });

  const switchOff = (id: string) =>
    run(async () => {
      const res = await send("/api/share-links/off", { id });
      if (!res?.ok) return failed(res);
      setAsking("");
      await load();
    });

  const titleOf = (id: string) => layout.pages.find((p) => p.id === id)?.title ?? id;
  const date = (time: number) => shortDate(time, lang, new Date().getFullYear());
  /** "2026-12-29", the day as the server counts it, as a date of this device. */
  const day = (key: string) => {
    const [year, month, number] = key.split("-").map(Number);
    return date(new Date(year, month - 1, number).getTime());
  };
  const on = links?.filter((link) => !link.revoked) ?? [];
  const off = links?.filter((link) => link.revoked) ?? [];

  return (
    <aside class="panel share-links" aria-label={t.shareLinks}>
      <div class="panel-head">
        <h2>{t.shareLinks}</h2>
        <Button onClick={onClose}>{t.close}</Button>
      </div>
      <div class="panel-log">
        <p>{t.shareText}</p>
        {projects.length > 0 && (
          <form
            class="make-link"
            onSubmit={(e) => {
              e.preventDefault();
              if (label.trim()) void make();
            }}
          >
            {projects.length > 1 && (
              <label>
                {t.shareProject}
                <select value={page} onChange={(e) => setPage(e.currentTarget.value)}>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t.shareFor}
              <input
                value={label}
                maxLength={60}
                placeholder={t.shareForHint}
                autoComplete="off"
                onInput={(e) => setLabel(e.currentTarget.value)}
              />
            </label>
            <button type="submit" disabled={busy || !label.trim()}>
              {t.makeLink}
            </button>
          </form>
        )}
        {made && (
          <div class="made-link">
            <p role="status">{t.linkMade(made.label)}</p>
            <input
              readOnly
              value={made.address}
              aria-label={made.label}
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              onClick={() =>
                void navigator.clipboard.writeText(made.address).then(
                  () => setCopied(true),
                  () => null,
                )
              }
            >
              {copied ? t.linkCopied : t.copyLink}
            </Button>
          </div>
        )}
        {problem && (
          <p class="problem" role="alert">
            {problem}
          </p>
        )}
        {links && !links.length && <p>{t.noLinks}</p>}
        {on.length > 0 && (
          <ul class="links">
            {on.map((link) => (
              <li key={link.id}>
                <p>
                  <b>{link.label}</b> · {titleOf(link.page)} · {t.linkMadeOn(date(link.made))} ·{" "}
                  {link.opened ? t.linkOpened(day(link.opened)) : t.linkNotOpened}
                </p>
                {asking === link.id ? (
                  <div class="asked">
                    <p>{t.switchOffAsk(link.label)}</p>
                    <button type="button" disabled={busy} onClick={() => void switchOff(link.id)}>
                      {t.yesSwitchOff}
                    </button>{" "}
                    <button type="button" onClick={() => setAsking("")}>
                      {t.cancel}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label={t.switchOffOf(link.label)}
                    onClick={() => setAsking(link.id)}
                  >
                    {t.switchOff}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {off.length > 0 && (
          <>
            <h3>{t.linksOff}</h3>
            <ul class="links off">
              {off.map((link) => (
                <li key={link.id}>
                  {link.label} · {titleOf(link.page)} · {t.linkOffSince(date(link.revoked!))}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </aside>
  );
}
