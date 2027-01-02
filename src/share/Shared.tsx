import { Fragment } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { dayKey, monthName, shortDate, WEEKDAYS, type Lang } from "../core/dates";
import type { JournalField } from "../core/layout";
import { Linked } from "../app/ui";
import { columnTotal, entriesOf, monthDays, totalText } from "../core/project";
import type { SharedProject, SharedSection } from "../core/share";
import { Sheet } from "../core/sheet";
import { browserLang, WORDS, type Words } from "./words";

/** The page id the cells are kept under here: an answer holds one project. */
const PAGE = "shared";
/** On the project's page a section shows its newest; on its own page, all of it. */
const DAYS_ON_PAGE = 14;
const ENTRIES_ON_PAGE = 5;
const DAY_ROW = /^\d{4}-\d{2}-\d{2}$/;

type Answer = { project: SharedProject } | { problem: "gone" | "busy" | "failed" };

/**
 * "#<key>", "#<key>/<section>" for a section alone, or "#<key>/<section>/<entry>" for a section
 * alone with one of its entries opened and brought into view.
 */
function place() {
  const [key, section = "", entry = ""] = location.hash.slice(1).split("/");
  return { key, section, entry };
}

/** Asks for the project with the key, and nothing else: no cookie goes with it. */
async function load(key: string): Promise<Answer> {
  if (!/^([\w-]{22}|[\w-]{43})$/.test(key)) return { problem: "gone" };
  try {
    const res = await fetch("/api/share", {
      headers: { "share-key": key },
      credentials: "omit",
      cache: "no-store",
    });
    if (res.ok) return { project: (await res.json()) as SharedProject };
    return { problem: res.status === 404 ? "gone" : res.status === 429 ? "busy" : "failed" };
  } catch {
    return { problem: "failed" };
  }
}

export function Shared() {
  const [where, setWhere] = useState(place);
  const [answer, setAnswer] = useState<Answer | null>(null);

  useEffect(() => {
    const moved = () => setWhere(place());
    addEventListener("hashchange", moved);
    return () => removeEventListener("hashchange", moved);
  }, []);

  // The project's page and its sections come from one answer; a reload asks again.
  useEffect(() => {
    let current = true;
    setAnswer(null);
    void load(where.key).then((loaded) => current && setAnswer(loaded));
    return () => {
      current = false;
    };
  }, [where.key]);

  if (answer && "project" in answer) {
    const { section, entry } = where;
    return (
      <Project
        project={answer.project}
        link={where.key}
        only={section}
        target={section && entry ? `${section}/${entry}` : ""}
      />
    );
  }
  const words = WORDS[browserLang()];
  return <p class="message">{answer ? words[answer.problem] : words.loading}</p>;
}

interface View {
  project: SharedProject;
  sheet: Sheet;
  /** The key: every address on the page starts with it. */
  link: string;
  words: Words;
  thisYear: number;
  /** On a section's own page: all it holds. */
  all: boolean;
  /** The row of the entry the address opens, or "". */
  target: string;
}

interface SectionProps extends View {
  section: SharedSection;
}

interface ProjectProps {
  project: SharedProject;
  link: string;
  only: string;
  target: string;
}

function Project({ project, link, only, target }: ProjectProps) {
  const sheet = useMemo(() => {
    const sheet = new Sheet();
    for (const { row, col, value } of project.cells) sheet.set(PAGE, row, col, value);
    return sheet;
  }, [project]);
  const alone = project.sections.find((s) => s.id === only);
  // A project of nothing but quotes shows them all, as the app does.
  const { sections } = project;
  const whole =
    alone ?? (sections.length === 1 && sections[0].kind === "quotes" ? sections[0] : undefined);
  const words = WORDS[project.lang];
  const view: View = {
    project,
    sheet,
    link,
    words,
    thisYear: new Date().getFullYear(),
    all: !!whole,
    target: alone ? target : "",
  };

  useEffect(() => {
    document.title = project.title;
  }, [project.title]);
  // A section starts at its top, and so does the project coming back; an entry opened from
  // the line of its day is brought into view.
  useEffect(() => {
    const entries = [...document.querySelectorAll<HTMLElement>("[data-row]")];
    const entry = view.target && entries.find((e) => e.dataset.row === view.target);
    if (entry) entry.scrollIntoView({ block: "start" });
    else scrollTo(0, 0);
  }, [only, target]);

  return (
    <article>
      {alone && (
        <a class="up" href={`#${link}`}>
          {project.title}
        </a>
      )}
      <h1>{alone ? alone.title : project.title}</h1>
      {!alone && project.note && (
        <p class="note">
          <Linked text={project.note} />
        </p>
      )}
      {!alone && project.sections.length > 1 && (
        <p class="outline">
          {project.sections.map((s, i) => (
            <Fragment key={s.id}>
              {i > 0 && "\u00a0· "}
              <a href={`#${link}/${s.id}`}>{s.title}</a>
            </Fragment>
          ))}
        </p>
      )}
      {(whole ? [whole] : sections).map((section) =>
        section.kind === "journal" ? (
          <Journal key={section.id} {...view} section={section} />
        ) : section.kind === "quotes" ? (
          <Quotes key={section.id} {...view} section={section} />
        ) : (
          <Notes key={section.id} {...view} section={section} />
        ),
      )}
      <footer>{words.readOnly}</footer>
    </article>
  );
}

/** An entry made on a day, shown under that day's line as in the app. */
interface Made {
  row: string;
  title: string;
  section: string;
}

/** The entries of every section, by the day each was made. */
function madeOn(project: SharedProject, sheet: Sheet): Map<string, Made[]> {
  const found = new Map<string, Made[]>();
  for (const section of project.sections) {
    if (section.kind !== "notes") continue;
    for (const { row, title, at } of entriesOf(sheet, PAGE, section.id)) {
      if (!at || !title) continue;
      const date = new Date(at);
      const day = dayKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
      found.set(day, [...(found.get(day) ?? []), { row, title, section: section.title }]);
    }
  }
  return found;
}

/** The days with something written or made, newest first, under the line of their month. */
function Journal({ project, sheet, link, words, thisYear, all, section }: SectionProps) {
  const fields = section.fields ?? [];
  const made = madeOn(project, sheet);
  const written = [
    ...new Set([
      ...[...sheet.rows(PAGE).keys()].filter((row) => DAY_ROW.test(row)),
      ...made.keys(),
    ]),
  ];
  written.sort().reverse();
  const days = all ? written : written.slice(0, DAYS_ON_PAGE);

  /** "December · 42 h": the month, with the sums and averages its columns ask for. */
  const monthLine = (month: string) => {
    const [year, number] = month.split("-").map(Number);
    const totals = fields.flatMap((field) => {
      const total = columnTotal(sheet, PAGE, field, monthDays(year, number), project.numbers);
      return total === null ? [] : [totalText(field, total, project.numbers, words.average)];
    });
    return [monthName({ year, month: number }, project.lang, thisYear), ...totals].join(" · ");
  };

  let month = "";
  return (
    <section class="journal">
      {!all && (
        <h2>
          <a href={`#${link}/${section.id}`}>{section.title}</a>
        </h2>
      )}
      {!days.length && <p class="quiet">{words.nothingYet}</p>}
      {days.map((day) => {
        const heading = day.slice(0, 7) !== month;
        month = day.slice(0, 7);
        return (
          <Fragment key={day}>
            {heading && <h3>{monthLine(month)}</h3>}
            <DayLine
              day={day}
              fields={fields}
              sheet={sheet}
              lang={project.lang}
              link={link}
              made={made.get(day)}
            />
          </Fragment>
        );
      })}
      {!all && written.length > days.length && (
        <a class="all" href={`#${link}/${section.id}`}>
          {words.wholeJournal}
        </a>
      )}
    </section>
  );
}

interface DayProps {
  day: string;
  fields: JournalField[];
  sheet: Sheet;
  lang: Lang;
  link: string;
  made: Made[] | undefined;
}

/**
 * A day as the owner sees it: the date, a box for each column, and under them the entries made
 * that day, each opening its section at that entry.
 */
function DayLine({ day, fields, sheet, lang, link, made }: DayProps) {
  const [year, month, date] = day.split("-").map(Number);
  const columns = [
    "3.2rem",
    ...fields.map((f) => (f.type === "number" ? "7rem" : "minmax(0, 1fr)")),
  ].join(" ");
  return (
    <div class="day" style={{ "--columns": columns }}>
      <span class="date">
        {WEEKDAYS[lang][new Date(year, month - 1, date).getDay()]} {date}
      </span>
      {fields.map((field) => {
        const value = sheet.get(PAGE, day, field.id);
        const number = field.type === "number";
        return (
          <span class={number ? "box number" : "box"} key={field.id} title={field.label}>
            {value && (number ? value : <Linked text={value} />)}
            {value && number && (field.unit ? ` ${field.unit}` : "")}
          </span>
        );
      })}
      {made && (
        <div class="made">
          {made.map(({ row, title, section }) => (
            <p key={row}>
              <a href={`#${link}/${row}`}>{title}</a> <span class="section">{section}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Entries, newest first: each a title with its date, opening to its text. */
function Notes({ project, sheet, link, words, thisYear, all, target, section }: SectionProps) {
  const entries = entriesOf(sheet, PAGE, section.id);
  const shown = all ? entries : entries.slice(0, ENTRIES_ON_PAGE);
  return (
    <section class="notes">
      {!all && (
        <h2>
          <a href={`#${link}/${section.id}`}>{section.title}</a>
        </h2>
      )}
      {!entries.length && <p class="quiet">{words.nothingYet}</p>}
      {shown.map(({ row, title, text, at }) => (
        <details class="entry" key={row} data-row={row} open={row === target}>
          <summary>
            <h3>
              <Linked text={title} />
              {at ? <span class="date">{shortDate(at, project.lang, thisYear)}</span> : null}
            </h3>
          </summary>
          {text && (
            <p>
              <Linked text={text} />
            </p>
          )}
        </details>
      ))}
      {!all && entries.length > shown.length && (
        <a class="all" href={`#${link}/${section.id}`}>
          {words.allEntries(entries.length)}
        </a>
      )}
    </section>
  );
}

/** Quotes, newest first: each whole, with the day it was written. */
function Quotes({ project, sheet, link, words, thisYear, all, section }: SectionProps) {
  const quotes = entriesOf(sheet, PAGE, section.id).filter((quote) => quote.text);
  const shown = all ? quotes : quotes.slice(0, ENTRIES_ON_PAGE);
  return (
    <section class="quotes">
      {!all && (
        <h2>
          <a href={`#${link}/${section.id}`}>{section.title}</a>
        </h2>
      )}
      {!quotes.length && <p class="quiet">{words.nothingYet}</p>}
      {shown.map(({ row, text, at }) => (
        <div class="quote" key={row}>
          <p>
            <Linked text={text} />
          </p>
          {at ? <span class="date">{shortDate(at, project.lang, thisYear)}</span> : null}
        </div>
      ))}
      {!all && quotes.length > shown.length && (
        <a class="all" href={`#${link}/${section.id}`}>
          {words.allQuotes(quotes.length)}
        </a>
      )}
    </section>
  );
}
