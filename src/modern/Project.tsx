import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Strings } from "../app/i18n";
import type { Store } from "../app/store";
import { CellInput } from "../app/ui";
import { dayKey, MONTH_NAMES, WEEKDAYS, type Lang } from "../core/dates";
import type { Day } from "../core/days";
import type { JournalField, PageOf, Section } from "../core/layout";
import {
  columnTotal,
  entriesOf,
  journalDays,
  monthDays,
  rowTime,
  withLinks,
} from "../core/project";
import { newRowId } from "../core/sheet";
import { formatNumber, uncounted } from "../core/values";

type Project = PageOf<"project">;

/** On the whole page each section shows its newest entries; its own page shows them all. */
const ENTRIES_ON_PAGE = 5;
/** Older days of the journal with something written, below the last two weeks. */
const OLDER_DAYS_ON_PAGE = 7;

export interface ProjectProps {
  page: Project;
  /** The section shown alone, with all it holds: the part of the address after the slash. */
  only: string | undefined;
  store: Store;
  lang: Lang;
  today: Day;
  t: Strings;
}

interface SectionProps extends Omit<ProjectProps, "only"> {
  section: Section;
  /** On the section's own page: everything it holds. */
  all: boolean;
}

const address = (page: Project, section?: Section) =>
  `#${page.id}${section ? `/${section.id}` : ""}`;

/** A project: its title and note, the line of its sections, then the sections. */
export function ProjectPage({ page, only, ...rest }: ProjectProps) {
  const top = useRef<HTMLDivElement>(null);
  const sections = page.sections.filter((s) => !s.hidden);
  const alone = sections.find((s) => s.id === only);

  // A section opened from the page starts at its top, and so does the page coming back.
  useEffect(() => top.current?.scrollTo(0, 0), [only]);

  return (
    <div class="modern-page" ref={top}>
      <article class="column">
        {alone && (
          <a class="up" href={address(page)}>
            {page.title}
          </a>
        )}
        <h1>{alone ? alone.title : page.title}</h1>
        {!alone && page.note && (
          <p class="note">
            <Linked text={page.note} />
          </p>
        )}
        {!alone && sections.length > 1 && (
          <p class="outline">
            {sections.map((s, i) => {
              const count =
                s.kind === "notes" ? entriesOf(rest.store.sheet, page.id, s.id).length : 0;
              return (
                <Fragment key={s.id}>
                  {i > 0 && " · "}
                  <a href={address(page, s)}>{count ? `${s.title} ${count}` : s.title}</a>
                </Fragment>
              );
            })}
          </p>
        )}
        {(alone ? [alone] : sections).map((section) => {
          const props = { ...rest, page, section, all: !!alone };
          return section.kind === "journal" ? (
            <Journal key={section.id} {...props} />
          ) : (
            <Notes key={section.id} {...props} />
          );
        })}
      </article>
    </div>
  );
}

/** Text with its web addresses as links that open in a new tab. */
function Linked({ text }: { text: string }) {
  return (
    <>
      {withLinks(text).map((part, i) =>
        typeof part === "string" ? (
          part
        ) : (
          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">
            {part.href}
          </a>
        ),
      )}
    </>
  );
}

/**
 * "December · 42 km · avg 81.6 kg": a month, with the sums and averages its columns ask for.
 * Without any of them, only the month's name, or nothing when `bare` is set.
 */
function monthLine(props: SectionProps, month: string, bare = false): string {
  const { store, page, section, lang, today, t } = props;
  const [year, number] = month.split("-").map(Number);
  const days = monthDays(year, number);
  const totals = (section.fields ?? []).flatMap((field: JournalField) => {
    const total = columnTotal(store.sheet, page.id, field, days, lang);
    if (total === null) return [];
    const value = formatNumber(total, lang, { decimals: field.total === "avg" ? 1 : 2 });
    const text = field.unit ? `${value} ${field.unit}` : `${field.label} ${value}`;
    return [field.total === "avg" ? `${t.average} ${text}` : text];
  });
  if (bare && !totals.length) return "";
  const name = MONTH_NAMES[lang][number - 1] + (year === today.year ? "" : ` ${year}`);
  return [name, ...totals].join(" · ");
}

/** A line a day: every day of the last two weeks, and older days with something written. */
function Journal(props: SectionProps) {
  const { page, section, store, lang, today, t, all } = props;
  const fields = section.fields ?? [];
  // The app loads this year and the one before when it starts.
  const [oldest, setOldest] = useState(today.year - 1);
  const ids = fields.map((f) => f.id);
  const { recent, older } = journalDays(store.sheet, page.id, ids, today);
  const days = [...recent, ...(all ? older : older.slice(0, OLDER_DAYS_ON_PAGE))];
  const made = madeOn(props);
  const columns = [
    "4.2rem",
    ...fields.map((f) => (f.type === "number" ? "8rem" : "minmax(0, 1fr)")),
  ];
  const unread = days.some((day) =>
    fields.some(
      (f) => f.type === "number" && uncounted("number", store.sheet.get(page.id, day, f.id), lang),
    ),
  );
  let month = "";
  return (
    <section class="journal" style={{ "--columns": columns.join(" ") }}>
      {!all && (
        <h2>
          <a href={address(page, section)}>{section.title}</a>{" "}
          <span>{monthLine(props, recent[0].slice(0, 7), true)}</span>
        </h2>
      )}
      {fields.length > 1 && (
        <div class="day labels" aria-hidden="true">
          <span />
          {fields.map((f) => (
            <span key={f.id}>{f.label}</span>
          ))}
        </div>
      )}
      {days.map((day, i) => {
        // On the whole page the heading above holds the first month.
        const heading = day.slice(0, 7) !== month && (all || i > 0);
        month = day.slice(0, 7);
        return (
          <Fragment key={day}>
            {heading && <h3 class="month">{monthLine(props, month)}</h3>}
            <DayLine {...props} day={day} first={i === 0} made={made.get(day)} />
          </Fragment>
        );
      })}
      {unread && <p class="hint">{t.uncountedHint}</p>}
      {!all && older.length > OLDER_DAYS_ON_PAGE && (
        <a class="all" href={address(page, section)}>
          {t.wholeJournal}
        </a>
      )}
      {all && (
        <button
          class="earlier"
          onClick={async () => {
            await store.loadYears([String(oldest - 1)]);
            setOldest(oldest - 1);
          }}
        >
          {t.previous} ({oldest - 1})
        </button>
      )}
    </section>
  );
}

interface Made {
  section: Section;
  title: string;
  row: string;
}

interface DayProps extends SectionProps {
  day: string;
  /** Today's line: an empty box without a unit says what it is for. */
  first: boolean;
  made: Made[] | undefined;
}

function DayLine({ page, section, store, lang, day, first, made }: DayProps) {
  const [year, month, date] = day.split("-").map(Number);
  return (
    <div class="day">
      <span class="date">
        {WEEKDAYS[lang][new Date(year, month - 1, date).getDay()]} {date}
      </span>
      <Boxes
        page={page}
        fields={section.fields ?? []}
        day={day}
        store={store}
        lang={lang}
        label={(field) => `${field.label} ${date}.${month}.${year}`}
        hints={first}
      />
      {made && (
        <p class="made">
          {made.map(({ section: where, title, row }) => (
            <a key={row} href={address(page, where)}>
              {title}
            </a>
          ))}
        </p>
      )}
    </div>
  );
}

interface BoxesProps {
  page: Project;
  fields: JournalField[];
  day: string;
  store: Store;
  lang: Lang;
  /** What a box is called for a screen reader. */
  label: (field: JournalField) => string;
  /** Whether an empty box without a unit says what it is for. */
  hints: boolean;
}

/** A journal's boxes for one day, as on the project's page and on the desk. */
export function Boxes({ page, fields, day, store, lang, label, hints }: BoxesProps) {
  return (
    <>
      {fields.map((field) => (
        <span key={field.id} class={`box ${field.type}`}>
          <CellInput
            value={store.sheet.get(page.id, day, field.id)}
            onChange={(value) => store.set(page.id, day, field.id, value)}
            type={field.type === "number" ? "number" : undefined}
            label={label(field)}
            lang={lang}
            multiline={field.type === "text"}
            placeholder={hints && !field.unit ? field.label : undefined}
          />
          {field.unit && <span class="unit">{field.unit}</span>}
        </span>
      ))}
    </>
  );
}

/** The titles of the entries made on each day, to show under that day's line. */
function madeOn({ store, page }: SectionProps) {
  const found = new Map<string, Made[]>();
  for (const section of page.sections) {
    if (section.hidden || section.kind !== "notes") continue;
    for (const { row, title, at } of entriesOf(store.sheet, page.id, section.id)) {
      if (!at || !title) continue;
      const date = new Date(at);
      const day = dayKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
      found.set(day, [...(found.get(day) ?? []), { section, title, row }]);
    }
  }
  return found;
}

/** Entries, newest first, under a line that adds one. */
function Notes(props: SectionProps) {
  const { page, section, store, t, all } = props;
  // The new entry's row, made by the first key pressed in the add line, so the entry is dated
  // by when it was written. It stays in that line, with the cursor, until the cursor leaves.
  const adding = useRef("");
  const [, moved] = useState(0);
  // The entry the cursor is in keeps its place even while it is cleared to be typed again.
  const [held, setHeld] = useState("");
  let entries = entriesOf(store.sheet, page.id, section.id).filter((e) => e.row !== adding.current);
  if (held && held !== adding.current && !entries.some((e) => e.row === held)) {
    const at = rowTime(held.slice(section.id.length + 1));
    entries = [...entries, { row: held, title: "", text: "", at }].sort((a, b) =>
      a.row < b.row ? 1 : -1,
    );
  }
  const shown = all ? entries : entries.slice(0, ENTRIES_ON_PAGE);
  const begin = () => (adding.current ||= `${section.id}/${newRowId()}`);
  return (
    <section class="notes">
      {!all && (
        <h2>
          <a href={address(page, section)}>{section.title}</a>{" "}
          {entries.length > 0 && <span>{entries.length}</span>}
        </h2>
      )}
      <EntryEditor
        key="add"
        {...props}
        row={adding.current}
        begin={begin}
        label={t.newEntry(section.title)}
        placeholder={section.hint ?? t.entryHint}
        onLeave={() => {
          adding.current = "";
          moved((n) => n + 1);
        }}
      />
      {shown.map((entry) => (
        <EntryEditor
          key={entry.row}
          {...props}
          row={entry.row}
          at={entry.at}
          onEnter={() => setHeld(entry.row)}
          onLeave={() => setHeld((row) => (row === entry.row ? "" : row))}
        />
      ))}
      {!all && entries.length > shown.length && (
        <a class="all" href={address(page, section)}>
          {t.allEntries(entries.length)}
        </a>
      )}
    </section>
  );
}

interface EntryProps extends SectionProps {
  /** Empty in the add line until its first key. */
  row: string;
  at?: number;
  /** The add line: makes the entry's row when the first key is pressed in it. */
  begin?: () => string;
  label?: string;
  placeholder?: string;
  onEnter?: () => void;
  onLeave?: () => void;
}

/**
 * An entry: its title, and its text under it. The text shows its addresses as links, and is
 * a box to type in while the cursor is in the entry. Both wrap, so nothing is cut off on a phone.
 */
function EntryEditor(props: EntryProps) {
  const { page, row, store, lang, today, t, at, begin, label, placeholder } = props;
  const title = row ? store.sheet.get(page.id, row, "title") : "";
  const text = row ? store.sheet.get(page.id, row, "text") : "";
  const [inside, setInside] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toText = useRef(false);

  const textBox = () => box.current?.querySelector<HTMLElement>(":scope > textarea");

  useEffect(() => {
    if (!toText.current) return;
    toText.current = false;
    textBox()?.focus();
  });

  const set = (col: string) => (value: string) => {
    const target = row || begin?.();
    if (target) store.set(page.id, target, col, value);
  };
  return (
    <div
      class={begin ? "entry new" : "entry"}
      ref={box}
      onFocusIn={() => {
        setInside(true);
        props.onEnter?.();
      }}
      onFocusOut={(e) => {
        if (box.current?.contains(e.relatedTarget as Node | null)) return;
        setInside(false);
        props.onLeave?.();
      }}
      onKeyDown={(e) => {
        // Enter in the title goes on to the text under it: a title is one line.
        if (e.key !== "Enter" || !(e.target as Element).closest(".entry-head")) return;
        e.preventDefault();
        textBox()?.focus();
      }}
    >
      <div class="entry-head">
        <CellInput
          value={title}
          onChange={set("title")}
          label={label ?? t.entryTitle}
          placeholder={placeholder}
          lang={lang}
          multiline
        />
        {at ? <span class="date">{shortDate(at, lang, today.year)}</span> : null}
      </div>
      {inside && (title || text || !begin) ? (
        <CellInput value={text} onChange={set("text")} label={t.entryText} lang={lang} multiline />
      ) : text ? (
        <p
          class="body"
          onClick={(e) => {
            if ((e.target as Element).closest("a")) return;
            toText.current = true;
            setInside(true);
          }}
        >
          <Linked text={text} />
        </p>
      ) : null}
    </div>
  );
}

function shortDate(at: number, lang: Lang, thisYear: number): string {
  const date = new Date(at);
  return date.toLocaleDateString(lang === "pl" ? "pl-PL" : "en-GB", {
    day: "numeric",
    month: "short",
    year: date.getFullYear() === thisYear ? undefined : "numeric",
  });
}
