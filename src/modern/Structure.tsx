import { useEffect, useState } from "preact/hooks";
import type { Strings } from "../app/i18n";
import type { Store } from "../app/store";
import type { Lang } from "../core/dates";
import type { Layout, Page, PageOf, Section } from "../core/layout";
import {
  addSection,
  hidePage,
  hideSection,
  MOST_SECTIONS,
  MOST_TEMPLATES,
  movePage,
  moveSection,
  renamePage,
  renameSection,
  saveTemplate,
  sectionCount,
} from "../core/structure";
import { NewProject } from "./Desk";

export interface StructureProps {
  page: Page;
  store: Store;
  lang: Lang;
  t: Strings;
  saveLayout: (layout: Layout) => Promise<boolean>;
  /** Leaves the structure for the notes. */
  onDone: () => void;
}

type Change = (make: (layout: Layout) => Layout | null) => Promise<boolean>;

/**
 * A page's structure in place of its notes, so nothing can be typed into them meanwhile: on the
 * desk the projects, on a project its sections. Each change is saved at once as a version of
 * the layout, so History can take it back.
 */
export function Structure(props: StructureProps) {
  const { page, store, t, saveLayout, onDone } = props;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const change: Change = async (make) => {
    // The layout as it is now: a sync may have brought a newer one since the page was drawn.
    const layout = store.layout!;
    const next = make(layout);
    if (!next || next === layout) return false;
    setBusy(true);
    setProblem("");
    try {
      const saved = await saveLayout(next);
      if (!saved) setProblem(t.structureMoved);
      return saved;
    } catch {
      setProblem(t.structureFailed);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="modern-page">
      <article class="column structure">
        <div class="building">
          <p>{t.buildingText}</p>
          <button onClick={onDone}>{t.done}</button>
        </div>
        {problem && (
          <p class="problem" role="alert">
            {problem}
          </p>
        )}
        {page.kind === "desk" && <Projects {...props} busy={busy} change={change} />}
        {page.kind === "project" && (
          <Sections {...props} project={page} busy={busy} change={change} />
        )}
      </article>
    </div>
  );
}

interface PartProps extends StructureProps {
  busy: boolean;
  change: Change;
}

/** The desk: every project in the order of the tabs, hidden ones too, and a new one. */
function Projects(props: PartProps) {
  const { page, store, t, busy, change } = props;
  const projects = store.layout!.pages.filter((p) => p.kind === "project");
  return (
    <>
      <h1>{page.title}</h1>
      <section>
        <h2>{t.projects}</h2>
        <ul class="parts-list">
          {projects.map((p, i) => (
            <Part
              key={p.id}
              title={p.title}
              hidden={!!p.hidden}
              hiddenText={t.hiddenProject(store.sheet.rows(p.id).size)}
              first={i === 0}
              last={i === projects.length - 1}
              busy={busy}
              t={t}
              rename={(name) => change((l) => renamePage(l, p.id, name))}
              move={(by) => change((l) => movePage(l, p.id, by))}
              hide={(hidden) => change((l) => hidePage(l, p.id, hidden))}
            />
          ))}
        </ul>
      </section>
      <NewProject {...props} />
    </>
  );
}

/** A project: its name, its sections in order, a new one, and keeping it as a template. */
function Sections(props: PartProps & { project: PageOf<"project"> }) {
  const { project, store, lang, t, busy, change } = props;
  const [name, setName] = useState("");
  /** The name of the template just saved from this project. */
  const [kept, setKept] = useState("");
  const { sections } = project;
  const hasJournal = sections.some((s) => s.kind === "journal");
  const full = (store.layout!.templates ?? []).length >= MOST_TEMPLATES;

  const add = async (kind: Section["kind"]) => {
    if (await change((l) => addSection(l, project.id, name, kind, lang))) setName("");
  };

  return (
    <>
      <NameBox
        value={project.title}
        label={t.projectName}
        big
        onSave={(title) => change((l) => renamePage(l, project.id, title))}
      />
      <section>
        <h2>{t.sections}</h2>
        <ul class="parts-list">
          {sections.map((s, i) => (
            <Part
              key={s.id}
              title={s.title}
              hidden={!!s.hidden}
              hiddenText={t.hiddenSection(sectionCount(store.sheet, project.id, s))}
              first={i === 0}
              last={i === sections.length - 1}
              busy={busy}
              t={t}
              rename={(title) => change((l) => renameSection(l, project.id, s.id, title))}
              move={(by) => change((l) => moveSection(l, project.id, s.id, by))}
              hide={(hidden) => change((l) => hideSection(l, project.id, s.id, hidden))}
            />
          ))}
        </ul>
      </section>
      {sections.length < MOST_SECTIONS && (
        <section class="new-section">
          <h2>{t.newSection}</h2>
          <input
            class="cell"
            value={name}
            maxLength={40}
            aria-label={t.sectionName}
            placeholder={t.sectionName}
            autoComplete="off"
            onInput={(e) => setName(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !busy && name.trim()) void add("notes");
            }}
          />
          <p class="kinds">
            {t.addAs}
            <button disabled={busy || !name.trim()} onClick={() => void add("notes")}>
              {t.entriesKind}
            </button>
            {!hasJournal && (
              <button disabled={busy || !name.trim()} onClick={() => void add("journal")}>
                {t.journalKind}
              </button>
            )}
          </p>
        </section>
      )}
      <section class="keep">
        <h2>{t.template}</h2>
        {kept ? (
          <p>{t.templateKept(kept)}</p>
        ) : full ? (
          <p>{t.templatesFull}</p>
        ) : (
          <button
            disabled={busy}
            onClick={async () => {
              if (await change((l) => saveTemplate(l, project.id, lang))) {
                setKept(store.layout!.templates!.at(-1)!.title);
              }
            }}
          >
            {t.keepTemplate}
          </button>
        )}
      </section>
    </>
  );
}

interface PartLineProps {
  title: string;
  hidden: boolean;
  hiddenText: string;
  first: boolean;
  last: boolean;
  busy: boolean;
  t: Strings;
  rename: (title: string) => Promise<boolean>;
  move: (by: -1 | 1) => Promise<boolean>;
  hide: (hidden: boolean) => Promise<boolean>;
}

/** A project or a section: its name in a box, up and down, hide or show. */
function Part({ title, hidden, hiddenText, first, last, busy, t, ...act }: PartLineProps) {
  return (
    <li class={hidden ? "part part-hidden" : "part"}>
      <NameBox value={title} label={t.nameOf(title)} onSave={act.rename} />
      <span class="actions">
        <button disabled={busy || first} aria-label={t.upOf(title)} onClick={() => act.move(-1)}>
          {t.up}
        </button>
        <button disabled={busy || last} aria-label={t.downOf(title)} onClick={() => act.move(1)}>
          {t.down}
        </button>
        <button
          disabled={busy}
          aria-label={hidden ? t.showOf(title) : t.hideOf(title)}
          onClick={() => act.hide(!hidden)}
        >
          {hidden ? t.show : t.hide}
        </button>
      </span>
      {hidden && <p class="hint">{hiddenText}</p>}
    </li>
  );
}

/** A name in a box, saved on Enter or on leaving the box; left empty, it goes back. */
function NameBox(props: {
  value: string;
  label: string;
  big?: boolean;
  onSave: (name: string) => Promise<boolean>;
}) {
  const { value, label, big, onSave } = props;
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      class={big ? "cell name-box big" : "cell name-box"}
      value={text}
      maxLength={40}
      aria-label={label}
      autoComplete="off"
      onInput={(e) => setText(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setText(value);
      }}
      onBlur={async () => {
        const name = text.trim();
        if (!name || name === value || !(await onSave(name))) setText(value);
      }}
    />
  );
}
