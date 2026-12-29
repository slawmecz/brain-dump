import { useState } from "preact/hooks";
import { STRINGS } from "../app/i18n";
import type { Lang } from "../core/dates";
import type { Layout } from "../core/layout";
import {
  builtInTemplates,
  paperLayout,
  paperRows,
  projectsLayout,
  starterCells,
} from "../core/starters";
import "./modern.css";

type Rows = [string, string, string, string][];

interface Props {
  lang: Lang;
  setLang: (lang: Lang) => void;
  /** Opened again while the notebook is still empty, from History or the menu. */
  again: boolean;
  onChoose: (layout: Layout, rows: Rows) => Promise<void>;
  onBack: () => void;
}

/** The first screen of a new notebook: what it starts with. */
export function Choose({ lang, setLang, again, onChoose, onBack }: Props) {
  const t = STRINGS[lang];
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function pick(layout: Layout, rows: Rows) {
    setBusy(true);
    setFailed(false);
    try {
      await onChoose(layout, rows);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const choices = [
    {
      id: "paper",
      make: () => pick(paperLayout(lang), starterCells(paperRows(lang))),
    },
    ...builtInTemplates(lang).map((template) => ({
      id: template.id,
      make: () => pick(projectsLayout(template, lang), []),
    })),
  ];

  return (
    <main class="choose">
      <h1>{t.chooseTitle}</h1>
      {again && <p>{t.chooseAgain}</p>}
      <div class="choices">
        {choices.map(({ id, make }) => (
          <button key={id} class="choice" disabled={busy} onClick={() => void make()}>
            <span class={`picture ${id === "paper" ? "paper" : "project"}`} aria-hidden="true" />
            <b>{t.choices[id][0]}</b>
            <span>{t.choices[id][1]}</span>
          </button>
        ))}
      </div>
      {failed && (
        <p class="problem" role="alert">
          {t.chooseFailed}
        </p>
      )}
      <p class="language">
        {t.language}:{" "}
        <button aria-pressed={lang === "en"} onClick={() => setLang("en")}>
          English
        </button>{" "}
        <button aria-pressed={lang === "pl"} onClick={() => setLang("pl")}>
          Polski
        </button>
      </p>
      {again && (
        <p class="back">
          <button onClick={onBack}>{t.back}</button>
        </p>
      )}
    </main>
  );
}
