import { useEffect, useRef, useState } from "preact/hooks";
import type { Strings } from "../app/i18n";
import type { Store } from "../app/store";
import { CellInput } from "../app/ui";
import { dayKey, shortDate, WEEKDAYS, type Lang } from "../core/dates";
import type { Day } from "../core/days";
import { tasksOf, weekHours, weekNumber, type Task } from "../core/desk";
import type { Layout, PageOf, Template } from "../core/layout";
import { newRowId } from "../core/sheet";
import { builtInTemplates, newId, projectFrom } from "../core/starters";
import { formatNumber } from "../core/values";
import { Boxes } from "./Project";

export interface DeskProps {
  page: PageOf<"desk">;
  store: Store;
  lang: Lang;
  /** How numbers are read and written: the language they were typed in (see numbersOf). */
  numbers: Lang;
  today: Day;
  t: Strings;
  /** Saves a changed layout on the server; false when another device changed it first. */
  saveLayout: (layout: Layout) => Promise<boolean>;
}

type Parts = Omit<DeskProps, "saveLayout">;

const locale = (lang: Lang) => (lang === "pl" ? "pl-PL" : "en-GB");

/** The first tab: the time and the week, the one to-do list, and today in every project. */
export function DeskPage(props: DeskProps) {
  return (
    <div class="modern-page">
      <article class="column desk">
        <Head {...props} />
        {props.page.note && <p class="note">{props.page.note}</p>}
        <div class="desk-columns">
          <Tasks {...props} />
          <TodayLines {...props} />
        </div>
        <NewProject {...props} folded />
      </article>
    </div>
  );
}

/** The time, the date and the week's hours: seven bars, all projects together. */
function Head({ store, lang, numbers, today, t }: Parts) {
  const date = new Date(today.year, today.month - 1, today.day);
  const week = weekHours(store.layout!, store.sheet, today, numbers);
  const most = Math.max(...week.days.map((d) => d.hours));
  const todayKey = dayKey(today.year, today.month, today.day);
  return (
    <header class="desk-head">
      <div>
        <Clock lang={lang} />
        <h1>
          <span>
            {date.toLocaleDateString(locale(lang), {
              weekday: "long",
              day: "numeric",
              month: "long",
            })}
          </span>{" "}
          <span>· {t.week(weekNumber(today))}</span>
        </h1>
      </div>
      <div class="week">
        <ol aria-label={t.hoursThisWeek}>
          {week.days.map(({ key, hours }) => {
            const [year, month, day] = key.split("-").map(Number);
            const height = most > 0 ? (Math.max(0, hours) / most) * 100 : 0;
            return (
              <li key={key} class={key === todayKey ? "today" : undefined}>
                <span class="weekday">
                  {WEEKDAYS[lang][new Date(year, month - 1, day).getDay()]}
                </span>
                <span class="hours-bar" style={{ "--height": `${height}%` }} />
                <span class="hours">{hours ? formatNumber(hours, numbers) : ""}</span>
              </li>
            );
          })}
        </ol>
        <p class="week-total">
          <b>{formatNumber(week.total, numbers)} h</b> {t.thisWeek}
        </p>
      </div>
    </header>
  );
}

/** The time, which moves on at the turn of each minute: the only thing on the desk that moves. */
function Clock({ lang }: { lang: Lang }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), 60_000 - (now.getTime() % 60_000));
    return () => clearTimeout(timer);
  }, [now]);
  return (
    <p class="clock">
      <time>{now.toLocaleTimeString(locale(lang), { hour: "2-digit", minute: "2-digit" })}</time>
    </p>
  );
}

/**
 * NOW, the rest still to do with a line that adds a task, what was ticked off today, and under
 * a heading that opens them, the tasks ticked off on other days.
 */
function Tasks({ page, store, lang, numbers, today, t }: Parts) {
  // The task in the add line: its row is made by its first key, and it stays there, with the
  // cursor, until Enter or until the cursor leaves.
  const adding = useRef("");
  const [, moved] = useState(0);
  // The task the cursor is in keeps its place even while it is cleared to be typed again.
  const [held, setHeld] = useState("");
  // Years of them are kept: they are drawn only while their heading is open.
  const [earlier, setEarlier] = useState(false);
  const addLine = useRef<HTMLDivElement>(null);
  const day = dayKey(today.year, today.month, today.day);
  const tasks = tasksOf(store.sheet, page.id, today, held);
  const notAdding = (list: Task[]) => list.filter((task) => task.row !== adding.current);
  const now = notAdding(tasks.now);
  const open = notAdding(tasks.open);
  const set = (row: string, col: string, value: string) => store.set(page.id, row, col, value);
  const added = () => {
    adding.current = "";
    moved((n) => n + 1);
  };

  const line = (task: Task, lifted: boolean) => (
    <li
      key={task.row}
      class="task"
      onFocusIn={() => setHeld(task.row)}
      onFocusOut={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setHeld((row) => (row === task.row ? "" : row));
      }}
      onKeyDown={(e) => {
        // A task is one line: Enter goes on to the next one, in the add line.
        if (e.key !== "Enter" || !(e.target instanceof HTMLTextAreaElement)) return;
        e.preventDefault();
        addLine.current?.querySelector("textarea")?.focus();
      }}
    >
      <button
        class="tick"
        aria-pressed="false"
        aria-label={t.tick(task.task)}
        onClick={() => set(task.row, "done", day)}
      />
      <CellInput
        value={task.task}
        onChange={(value) => set(task.row, "task", value)}
        label={t.task}
        numbers={numbers}
        multiline
      />
      {lifted ? (
        <button
          class="lift"
          aria-label={t.laterTask(task.task)}
          onClick={() => set(task.row, "now", "")}
        >
          {t.later}
        </button>
      ) : (
        <button
          class="lift"
          aria-label={t.liftTask(task.task)}
          onClick={() => set(task.row, "now", day)}
        >
          {t.lift}
        </button>
      )}
    </li>
  );

  return (
    <section class="tasks">
      {now.length > 0 && (
        <>
          <h2>{t.nowTasks}</h2>
          <ul class="now">{now.map((task) => line(task, true))}</ul>
        </>
      )}
      <h2>
        {t.toDo} {open.length > 0 && <span>{open.length}</span>}
      </h2>
      {open.length > 0 && <ul>{open.map((task) => line(task, false))}</ul>}
      <div
        class="task new"
        ref={addLine}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (adding.current) added();
        }}
        onFocusOut={(e) => {
          if (!addLine.current?.contains(e.relatedTarget as Node | null)) added();
        }}
      >
        <CellInput
          value={adding.current ? store.sheet.get(page.id, adding.current, "task") : ""}
          onChange={(value) => set((adding.current ||= newRowId()), "task", value)}
          label={t.newTask}
          placeholder={t.newTask}
          numbers={numbers}
          multiline
        />
      </div>
      {tasks.doneToday.length > 0 && (
        <>
          <h2>
            {t.doneToday} <span>{tasks.doneToday.length}</span>
          </h2>
          <ul class="done">
            {tasks.doneToday.map((task) => (
              <li key={task.row} class="task">
                <button
                  class="tick"
                  aria-pressed="true"
                  aria-label={t.tick(task.task)}
                  onClick={() => set(task.row, "done", "")}
                />
                <span class="done-text">{task.task}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {tasks.doneEarlier.length > 0 && (
        <details class="done-earlier" onToggle={(e) => setEarlier(e.currentTarget.open)}>
          <summary>
            <h2>
              {t.doneEarlier} <span>{tasks.doneEarlier.length}</span>
            </h2>
          </summary>
          {earlier && (
            <ul class="done">
              {tasks.doneEarlier.map((task) => {
                const [year, month, date] = task.done.split("-").map(Number);
                return (
                  <li key={task.row} class="task">
                    <button
                      class="tick"
                      aria-pressed="true"
                      aria-label={t.tick(task.task)}
                      onClick={() => set(task.row, "done", "")}
                    />
                    <span class="done-text">{task.task}</span>
                    <span class="done-day">
                      {shortDate(new Date(year, month - 1, date).getTime(), lang, today.year)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </details>
      )}
    </section>
  );
}

/** Today's line of every shown project's journal: the same boxes as on the project's page. */
function TodayLines({ store, numbers, today, t }: Parts) {
  const day = dayKey(today.year, today.month, today.day);
  const lines = store.layout!.pages.flatMap((page) => {
    // A project that starts later has no line before its first day.
    if (page.kind !== "project" || page.hidden || (page.starts ?? "") > day) return [];
    const journal = page.sections.find((s) => s.kind === "journal" && !s.hidden);
    return journal ? [{ page, journal }] : [];
  });
  if (!lines.length) return null;
  return (
    <section class="today">
      <h2>{t.today}</h2>
      {lines.map(({ page, journal }) => (
        <div key={page.id} class="today-line">
          <a href={`#${page.id}`}>{page.title}</a>
          <div class="boxes">
            <Boxes
              page={page}
              fields={journal.fields ?? []}
              day={day}
              store={store}
              numbers={numbers}
              label={(field) => `${page.title}: ${field.label}`}
              hints
            />
          </div>
        </div>
      ))}
    </section>
  );
}

interface NewProjectProps extends Omit<DeskProps, "page" | "today" | "numbers"> {
  /** One button until it is clicked: the desk stays open for months, and is not for this. */
  folded?: boolean;
}

/** A name, then the template to start from. Enter alone starts a plain project. */
export function NewProject({ store, lang, t, saveLayout, folded = false }: NewProjectProps) {
  const [open, setOpen] = useState(!folded);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const nameBox = useRef<HTMLInputElement>(null);
  const templates = [...builtInTemplates(lang), ...(store.layout!.templates ?? [])];

  useEffect(() => {
    if (folded && open) nameBox.current?.focus();
  }, [open]);

  const add = async (template: Template) => {
    const title = name.trim() || template.title;
    const project = { ...projectFrom(template, newId(title, "project")), title };
    // The layout as it is now: a sync may have brought a newer one since the desk was drawn.
    const layout = store.layout!;
    setBusy(true);
    setFailed(false);
    try {
      const saved = await saveLayout({ ...layout, pages: [...layout.pages, project] });
      if (!saved) throw new Error("The layout changed on another device");
      setName("");
      location.hash = project.id;
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class="new-project">
      {folded ? (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t.newProject}
        </button>
      ) : (
        <h2>{t.newProject}</h2>
      )}
      {open && (
        <>
          <input
            ref={nameBox}
            class="cell"
            value={name}
            maxLength={40}
            aria-label={t.projectName}
            placeholder={t.projectName}
            autoComplete="off"
            onInput={(e) => setName(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !busy) void add(templates.find((x) => x.id === "blank")!);
            }}
          />
          <p class="templates">
            {t.fromTemplate}
            {templates.map((template, i) => (
              <button key={i} disabled={busy} onClick={() => void add(template)}>
                {template.title}
              </button>
            ))}
          </p>
          {failed && (
            <p class="problem" role="alert">
              {t.addProjectFailed}
            </p>
          )}
        </>
      )}
    </section>
  );
}
