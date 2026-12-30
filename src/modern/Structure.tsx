import { useEffect, useState } from "preact/hooks";
import type { Strings } from "../app/i18n";
import type { Store } from "../app/store";
import { NameBox } from "../app/ui";
import type { Lang } from "../core/dates";
import { HOURS } from "../core/desk";
import type { Layout, Page, PageOf, Section } from "../core/layout";
import {
  addSection,
  hidePage,
  hideSection,
  linkClockify,
  MOST_SECTIONS,
  MOST_TEMPLATES,
  movePage,
  moveSection,
  renamePage,
  renameSection,
  saveTemplate,
  sectionCount,
} from "../core/structure";
import { clockifyProjects, clockifyState, type ClockifyProject } from "./Clockify";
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
      <HoursFrom {...props} />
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

/**
 * Where a journal's hours come from: typed, or a project in the connected Clockify. Shown only
 * with Clockify connected, or to undo a link made before.
 */
function HoursFrom({ project, t, busy, change }: PartProps & { project: PageOf<"project"> }) {
  const journal = project.sections.find((s) => s.kind === "journal" && !s.hidden);
  const takesHours = !!journal?.fields?.some((f) => f.id === HOURS);
  /** Clockify's projects; null without Clockify or a connection, undefined while asking. */
  const [list, setList] = useState<ClockifyProject[] | null | undefined>(undefined);

  useEffect(() => {
    if (!takesHours) return;
    let live = true;
    void clockifyState().then(async (state) => {
      const found = state?.connected ? await clockifyProjects() : null;
      if (live) setList(found);
    });
    return () => {
      live = false;
    };
  }, [takesHours]);

  if (!takesHours || (!list && !project.clockify)) return null;
  const known = list?.some((p) => p.id === project.clockify);
  return (
    <section class="hours-from">
      <h2>{t.clockifyProject}</h2>
      <select
        value={project.clockify ?? ""}
        disabled={busy}
        aria-label={t.clockifyProject}
        onChange={(e) => {
          const id = e.currentTarget.value;
          void change((l) => linkClockify(l, project.id, id));
        }}
      >
        <option value="">{t.clockifyNone}</option>
        {project.clockify && !known && (
          <option value={project.clockify}>{list ? t.clockifyGone : t.clockify}</option>
        )}
        {list?.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </section>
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
