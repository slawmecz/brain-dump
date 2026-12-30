import { Fragment, type ComponentChild } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Strings } from "../app/i18n";
import type { Store } from "../app/store";
import { CellInput, Linked } from "../app/ui";
import { addMonths, dayKey, monthName, shortDate, WEEKDAYS, type Lang } from "../core/dates";
import type { Day } from "../core/days";
import { HOURS } from "../core/desk";
import type { JournalField, PageOf, Section } from "../core/layout";
import {
  addDays,
  columnTotal,
  entriesOf,
  journalDays,
  monthDays,
  rowTime,
  totalText,
  weekOf,
} from "../core/project";
import { newRowId } from "../core/sheet";
import {
  dayOff,
  newestRecords,
  periodOf,
  recordsOf,
  TRAINING,
  trainingWritten,
} from "../core/training";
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
  /** How numbers are read and written: the language they were typed in (see numbersOf). */
  numbers: Lang;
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
            <Fragment key={section.id}>
              <Journal {...props} />
              {!alone && section.fields?.some((f) => f.id === TRAINING) && <Training {...props} />}
            </Fragment>
          ) : (
            <Notes key={section.id} {...props} />
          );
        })}
      </article>
    </div>
  );
}

/**
 * "December · 42 km · avg 81.6 kg": a month, with the sums and averages its columns ask for.
 * Without any of them, only the month's name, or nothing when `bare` is set.
 */
function monthLine(props: SectionProps, month: string, bare = false): string {
  const { store, page, section, lang, numbers, today, t } = props;
  const [year, number] = month.split("-").map(Number);
  const days = monthDays(year, number);
  const totals = (section.fields ?? []).flatMap((field: JournalField) => {
    const total = columnTotal(store.sheet, page.id, field, days, numbers);
    return total === null ? [] : [totalText(field, total, numbers, t.average)];
  });
  if (bare && !totals.length) return "";
  return [monthName({ year, month: number }, lang, today.year), ...totals].join(" · ");
}

/**
 * Under the Sport template's journal: this week, last week, this month and last month, each
 * with its days of training, its totals and the parts trained, then the newest record of each
 * exercise. A period with nothing written is left out.
 */
function Training(props: SectionProps) {
  const { page, section, store, lang, numbers, today, t } = props;
  const weeks = [0, -7, -14].map((n) => weekOf(addDays(today, n)));
  const months = [0, -1, -2].map((n) => {
    const month = addMonths(today, n);
    return { name: monthName(month, lang, today.year), days: monthDays(month.year, month.month) };
  });
  const periods = [
    { name: t.currentWeek, days: weeks[0], before: weeks[1] },
    { name: t.lastWeek, days: weeks[1], before: weeks[2] },
    { name: months[0].name, days: months[0].days, before: months[1].days },
    { name: months[1].name, days: months[1].days, before: months[2].days },
  ].flatMap(({ name, days, before }) => {
    const period = periodOf(store.sheet, page.id, section, days, before, numbers);
    return period.days || period.totals.length ? [{ name, ...period }] : [];
  });
  const records = recordsOf(page);
  const newest = records ? newestRecords(store.sheet, page.id, records.id) : [];
  if (!periods.length && !newest.length) return null;
  return (
    <section class="training">
      <h2>{t.summary}</h2>
      {periods.map(({ name, days, totals, parts }) => (
        <div class="line" key={name}>
          <p>
            <Pieces
              items={[
                <b>{name}</b>,
                t.trainingDays(days),
                ...totals.map(({ field, value, change }) => {
                  const text = totalText(field, value, numbers, t.average);
                  if (change === null || Math.abs(change) < 0.05) return text;
                  const shown = formatNumber(change, numbers, { sign: true, decimals: 1 });
                  return `${text} (${shown})`;
                }),
              ]}
            />
          </p>
          {parts.length > 0 && (
            <p class="parts">
              <Pieces items={parts.map(([part, count]) => `${part} ${count}`)} />
            </p>
          )}
        </div>
      ))}
      {records && newest.length > 0 && (
        <div class="line">
          <p>
            <Pieces
              items={[
                <b>{records.title}</b>,
                ...newest.map(({ title, at }) =>
                  at ? `${title} (${shortDate(at, lang, today.year)})` : title,
                ),
              ]}
            />
          </p>
        </div>
      )}
    </section>
  );
}

/** Short pieces with dots between them; a piece goes to the next line whole when it can. */
function Pieces({ items }: { items: ComponentChild[] }) {
  return (
    <>
      {items.map((item, i) => (
        <Fragment key={i}>
          {i > 0 && " "}
          <span class="piece">
            {item}
            {i < items.length - 1 && "\u00a0·"}
          </span>
        </Fragment>
      ))}
    </>
  );
}

/** "1 Jan 2027": a day as the lines are dated, written as the app writes dates. */
function dayText(day: string, lang: Lang, thisYear: number) {
  const [year, month, date] = day.split("-").map(Number);
  return shortDate(new Date(year, month - 1, date).getTime(), lang, thisYear);
}

/** A line a day: every day of the last two weeks, and older days with something written. */
function Journal(props: SectionProps) {
  const { page, section, store, lang, numbers, today, t, all } = props;
  const fields = section.fields ?? [];
  // The app loads this year, the one before and the next one when it starts.
  const [oldest, setOldest] = useState(today.year - 1);
  const ids = fields.map((f) => f.id);
  const { later, recent, older } = journalDays(store.sheet, page.id, ids, today, page.starts);
  const days = [...later, ...recent, ...(all ? older : older.slice(0, OLDER_DAYS_ON_PAGE))];
  const made = madeOn(props);
  const columns = [
    "4.2rem",
    ...fields.map((f) => (f.type === "number" ? "8rem" : "minmax(0, 1fr)")),
  ];
  const unread = days.some((day) =>
    fields.some(
      (f) =>
        f.type === "number" && uncounted("number", store.sheet.get(page.id, day, f.id), numbers),
    ),
  );
  let month = "";
  return (
    <section class={all ? "journal whole" : "journal"} style={{ "--columns": columns.join(" ") }}>
      {!all && (
        <h2>
          <a href={address(page, section)}>{section.title}</a>{" "}
          {days.length > 0 && <span>{monthLine(props, days[0].slice(0, 7), true)}</span>}
        </h2>
      )}
      {page.starts && !days.length && (
        <p class="hint">{t.startsOn(dayText(page.starts, lang, today.year))}</p>
      )}
      {fields.length > 1 && days.length > 0 && (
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
            <DayLine {...props} day={day} first={day === recent[0]} made={made.get(day)} />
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

const typedIn = (node: EventTarget | null) =>
  node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement;

/** How a day's line looks (see DayLine). */
interface Look {
  rest: boolean;
  /** Whether it has the Rest button. */
  offer: boolean;
  /** On a day of rest, the columns that have a box: those that hold something. */
  shown: string[];
}

/**
 * A day of the journal. In the Sport template's, a day with no training written has a Rest
 * button, and a day of rest is a short line of its own colour: the date, Rest, and only the
 * boxes that hold something.
 */
function DayLine({ page, section, store, lang, numbers, day, first, made, t }: DayProps) {
  const [year, month, date] = day.split("-").map(Number);
  const fields = section.fields ?? [];
  const value = (field: string) => store.sheet.get(page.id, day, field);
  const lookNow = (): Look => {
    const sport = fields.some((f) => f.id === TRAINING);
    const rest = sport && dayOff(value(TRAINING));
    return {
      rest,
      offer: sport && !rest && !trainingWritten(fields, value),
      shown: rest ? fields.filter((f) => value(f.id) !== "").map((f) => f.id) : [],
    };
  };
  // While the cursor is in the line, the line keeps the look it had when the cursor came, so no
  // box comes or goes under the cursor: "rest" typed by hand shortens the line once the cursor
  // leaves it. Null while the cursor is elsewhere.
  const [held, setHeld] = useState<Look | null>(null);
  const { rest, offer, shown } = held ?? lookNow();
  const mark = (training: string) => {
    store.set(page.id, day, TRAINING, training);
    setHeld(null);
  };
  const restLabel = `${t.rest} ${date}.${month}.${year}`;
  const box = (field: JournalField) => (
    <Box
      key={field.id}
      page={page}
      field={field}
      day={day}
      store={store}
      numbers={numbers}
      label={(f) => `${f.label} ${date}.${month}.${year}`}
      hints={first}
    />
  );
  return (
    <div
      class={`day${first ? " first" : ""}${rest ? " rest" : ""}`}
      onFocusIn={(e) => {
        if (held === null && typedIn(e.target)) setHeld(lookNow());
      }}
      onFocusOut={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(null);
      }}
    >
      <span class="date">
        {WEEKDAYS[lang][new Date(year, month - 1, date).getDay()]} {date}
      </span>
      {fields.map((field) => {
        if (rest && field.id === TRAINING) {
          return (
            <button
              key={field.id}
              type="button"
              class="rest-day"
              aria-pressed="true"
              aria-label={restLabel}
              onClick={() => mark("")}
            >
              {t.rest}
            </button>
          );
        }
        if (rest && !shown.includes(field.id)) return <span key={field.id} class="gap" />;
        if (field.id !== TRAINING) return box(field);
        return (
          <span key={field.id} class="training">
            {offer && (
              <button
                type="button"
                class="rest-day"
                aria-pressed="false"
                aria-label={restLabel}
                onClick={() => mark(t.rest)}
              >
                {t.rest}
              </button>
            )}
            {box(field)}
          </span>
        );
      })}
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
  numbers: Lang;
  /** What a box is called for a screen reader. */
  label: (field: JournalField) => string;
  /** Whether an empty box without a unit says what it is for. */
  hints: boolean;
}

interface BoxProps extends Omit<BoxesProps, "fields"> {
  field: JournalField;
}

/** A journal's boxes for one day, as on the project's page and on the desk. */
export function Boxes({ fields, ...props }: BoxesProps) {
  return (
    <>
      {fields.map((field) => (
        <Box key={field.id} field={field} {...props} />
      ))}
    </>
  );
}

/**
 * The box of one column for one day. Hours that come from Clockify are shown, not typed: the
 * next reading would write over them.
 */
function Box({ page, field, day, store, numbers, label, hints }: BoxProps) {
  return (
    <span class={`box ${field.type}`}>
      {page.clockify && field.id === HOURS && field.type === "number" ? (
        <input
          class="cell number from-clockify"
          value={store.sheet.get(page.id, day, field.id)}
          aria-label={`${label(field)}, Clockify`}
          placeholder={hints ? "Clockify" : undefined}
          title="Clockify"
          size={1}
          readOnly
        />
      ) : (
        <CellInput
          value={store.sheet.get(page.id, day, field.id)}
          onChange={(value) => store.set(page.id, day, field.id, value)}
          type={field.type === "number" ? "number" : undefined}
          label={label(field)}
          numbers={numbers}
          multiline={field.type === "text"}
          lists
          words
          placeholder={hints && !field.unit ? field.label : undefined}
        />
      )}
      {field.unit && <span class="unit">{field.unit}</span>}
    </span>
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
  const { page, row, store, lang, numbers, today, t, at, begin, label, placeholder } = props;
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
          numbers={numbers}
          multiline
        />
        {at ? <span class="date">{shortDate(at, lang, today.year)}</span> : null}
      </div>
      {inside && (title || text || !begin) ? (
        <CellInput
          value={text}
          onChange={set("text")}
          label={t.entryText}
          numbers={numbers}
          multiline
          lists
        />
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
