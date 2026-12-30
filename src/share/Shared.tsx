import { Fragment } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { monthName, shortDate, WEEKDAYS, type Lang } from "../core/dates";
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

/** "#<key>", or "#<key>/<section>" for a section alone. */
function place() {
  const hash = location.hash.slice(1);
  const slash = hash.indexOf("/");
  return slash < 0
    ? { key: hash, section: "" }
    : { key: hash.slice(0, slash), section: hash.slice(slash + 1) };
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
    return <Project project={answer.project} link={where.key} only={where.section} />;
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
}

interface SectionProps extends View {
  section: SharedSection;
}

function Project({ project, link, only }: { project: SharedProject; link: string; only: string }) {
  const sheet = useMemo(() => {
    const sheet = new Sheet();
    for (const { row, col, value } of project.cells) sheet.set(PAGE, row, col, value);
    return sheet;
  }, [project]);
  const alone = project.sections.find((s) => s.id === only);
  const words = WORDS[project.lang];
  const view: View = {
    project,
    sheet,
    link,
    words,
    thisYear: new Date().getFullYear(),
    all: !!alone,
  };

  useEffect(() => {
    document.title = project.title;
  }, [project.title]);
  useEffect(() => scrollTo(0, 0), [only]);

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
          {project.sections.map((s, i) => {
            const count = s.kind === "notes" ? entriesOf(sheet, PAGE, s.id).length : 0;
            return (
              <Fragment key={s.id}>
                {i > 0 && "\u00a0· "}
                <a href={`#${link}/${s.id}`}>{count ? `${s.title} ${count}` : s.title}</a>
              </Fragment>
            );
          })}
        </p>
      )}
      {(alone ? [alone] : project.sections).map((section) =>
        section.kind === "journal" ? (
          <Journal key={section.id} {...view} section={section} />
        ) : (
          <Notes key={section.id} {...view} section={section} />
        ),
      )}
      <footer>{words.readOnly}</footer>
    </article>
  );
}

/** "3 h", or "Pages 12" for a number without a unit; text as it was written. */
function shownValue(field: JournalField, value: string): string {
  if (field.type !== "number") return value;
  return field.unit ? `${value} ${field.unit}` : `${field.label} ${value}`;
}

/** The days with something written, newest first, under the line of their month. */
function Journal({ project, sheet, link, words, thisYear, all, section }: SectionProps) {
  const fields = section.fields ?? [];
  const written = [...sheet.rows(PAGE).keys()].filter((row) => DAY_ROW.test(row));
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
            <DayLine day={day} fields={fields} sheet={sheet} lang={project.lang} />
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
}

function DayLine({ day, fields, sheet, lang }: DayProps) {
  const [year, month, date] = day.split("-").map(Number);
  const values = fields.flatMap((field) => {
    const value = sheet.get(PAGE, day, field.id);
    return value ? [shownValue(field, value)] : [];
  });
  return (
    <div class="day">
      <span class="date">
        {WEEKDAYS[lang][new Date(year, month - 1, date).getDay()]} {date}
      </span>
      <span class="values">
        {values.map((value, i) => (
          <Fragment key={i}>
            {i > 0 && "\u00a0· "}
            <Linked text={value} />
          </Fragment>
        ))}
      </span>
    </div>
  );
}

/** Entries, newest first: each a title with its date, and its text. */
function Notes({ project, sheet, link, words, thisYear, all, section }: SectionProps) {
  const entries = entriesOf(sheet, PAGE, section.id);
  const shown = all ? entries : entries.slice(0, ENTRIES_ON_PAGE);
  return (
    <section class="notes">
      {!all && (
        <h2>
          <a href={`#${link}/${section.id}`}>{section.title}</a>{" "}
          {entries.length > 0 && <span>{entries.length}</span>}
        </h2>
      )}
      {!entries.length && <p class="quiet">{words.nothingYet}</p>}
      {shown.map(({ row, title, text, at }) => (
        <div class="entry" key={row}>
          <h3>
            <Linked text={title} />
            {at ? <span class="date">{shortDate(at, project.lang, thisYear)}</span> : null}
          </h3>
          {text && (
            <p>
              <Linked text={text} />
            </p>
          )}
        </div>
      ))}
      {!all && entries.length > shown.length && (
        <a class="all" href={`#${link}/${section.id}`}>
          {words.allEntries(entries.length)}
        </a>
      )}
    </section>
  );
}
