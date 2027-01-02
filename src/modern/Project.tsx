import { Fragment, type ComponentChild, type CSSProperties } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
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
  fixWord,
  newestRecords,
  partText,
  periodOf,
  recordsOf,
  TRAINING,
  trains,
  typosIn,
  wordsUsed,
} from "../core/training";
import { formatHours, formatNumber, uncounted } from "../core/values";

type Project = PageOf<"project">;

/** On the whole page each section shows its newest entries; its own page shows them all. */
const ENTRIES_ON_PAGE = 5;
/** Older days of the journal with something written, below the last two weeks. */
const OLDER_DAYS_ON_PAGE = 7;

export interface ProjectProps {
  page: Project;
  /**
   * The part of the address after the slash: a section shown alone, with all it holds, and
   * after another slash one of its entries, opened and brought into view.
   */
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
  /** The row of the entry the address opens, or "". */
  target: string;
}

const address = (page: Project, section?: Section) =>
  `#${page.id}${section ? `/${section.id}` : ""}`;

/** A project: its title and note, the line of its sections, then the sections. */
export function ProjectPage({ page, only, ...rest }: ProjectProps) {
  const top = useRef<HTMLDivElement>(null);
  const sections = page.sections.filter((s) => !s.hidden);
  const [sectionId, entryId] = (only ?? "").split("/");
  const alone = sections.find((s) => s.id === sectionId);
  const target = alone && entryId ? `${alone.id}/${entryId}` : "";
  // A project of nothing but quotes shows them all under its name, which a heading would repeat.
  const whole =
    alone ?? (sections.length === 1 && sections[0].kind === "quotes" ? sections[0] : undefined);

  // A section opened from the page starts at its top, and so does the page coming back; an
  // entry opened from the line of its day is brought into view.
  useEffect(() => {
    const entries = [...(top.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
    const entry = target && entries.find((e) => e.dataset.row === target);
    if (entry) entry.scrollIntoView({ block: "start" });
    else top.current?.scrollTo(0, 0);
  }, [only]);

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
            {sections.map((s, i) => (
              <Fragment key={s.id}>
                {i > 0 && " · "}
                <a href={address(page, s)}>{s.title}</a>
              </Fragment>
            ))}
          </p>
        )}
        {(whole ? [whole] : sections).map((section) => {
          const props = { ...rest, page, section, all: !!whole, target };
          return section.kind === "journal" ? (
            <Fragment key={section.id}>
              <Journal {...props} />
              {!alone && section.fields?.some((f) => f.id === TRAINING) && <Training {...props} />}
            </Fragment>
          ) : (
            // Opened at an entry, a section is drawn anew: the entry is open before it is brought
            // into view, also when the project page showed it a moment ago.
            <Notes key={target || section.id} {...props} />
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
                  const shown =
                    field.id === HOURS
                      ? (change > 0 ? "+" : "") + formatHours(change)
                      : formatNumber(change, numbers, { sign: true, decimals: 1 });
                  return `${text} (${shown})`;
                }),
              ]}
            />
          </p>
          {parts.length > 0 && (
            <p class="parts">
              <Pieces items={parts.map((part) => partText(part, numbers))} />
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
  const sport = fields.some((f) => f.id === TRAINING);
  // The app loads this year, the one before and the next one when it starts.
  const [oldest, setOldest] = useState(today.year - 1);
  const ids = fields.map((f) => f.id);
  const { later, recent, older } = journalDays(store.sheet, page.id, ids, today, page.starts);
  const days = [...later, ...recent, ...(all ? older : older.slice(0, OLDER_DAYS_ON_PAGE))];
  const made = madeOn(props);
  // In Sport the training is the widest, and a day ends with "+".
  const columns = [
    "4.2rem",
    ...fields.map((f) =>
      f.type === "number" ? "8rem" : f.id === TRAINING ? "minmax(0, 2fr)" : "minmax(0, 1fr)",
    ),
    ...(sport ? ["2.4rem"] : []),
  ];
  // The words written in it, to tell a mistyped one by.
  const used = sport
    ? wordsUsed(store.sheet, page.id, fields, [...later, ...recent, ...older])
    : undefined;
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
            <DayLine
              {...props}
              day={day}
              first={day === recent[0]}
              made={made.get(day)}
              used={used}
            />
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
  /** In Sport, on how many days each word was written (see wordsUsed). */
  used?: Map<string, number>;
}

const typedIn = (node: EventTarget | null) =>
  node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement;

// Whether a mouse button or a finger is down. A line the cursor leaves changes only after the
// click or the tap: getting shorter before, it would move what is being clicked away.
let pressed = false;
addEventListener("pointerdown", () => (pressed = true), true);
addEventListener("pointerup", () => (pressed = false), true);
addEventListener("pointercancel", () => (pressed = false), true);

/** A day of the journal: the date and a box for each column, or a day of Sport (SportDay). */
function DayLine(props: DayProps) {
  const { page, section, store, lang, numbers, day, first, made } = props;
  const fields = section.fields ?? [];
  if (fields.some((f) => f.id === TRAINING)) return <SportDay {...props} />;
  const [year, month, date] = day.split("-").map(Number);
  return (
    <div class={`day${first ? " first" : ""}`}>
      <span class="date">
        {WEEKDAYS[lang][new Date(year, month - 1, date).getDay()]} {date}
      </span>
      {fields.map((field) => (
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
      ))}
      <MadeThatDay page={page} made={made} />
    </div>
  );
}

/** How a day of Sport looks (see SportDay). */
interface Look {
  rest: boolean;
  /** Whether it has the Rest button. */
  offer: boolean;
  /** The columns that have a box: those that hold something, and those just added. */
  shown: string[];
}

/**
 * A day of the Sport template's journal, as short as the day was: the date and only the boxes
 * that hold something, each column at its place down the days and what was trained in a colour
 * of its own. Buttons add the others: one for each on today's line, behind "+" on the other days.
 * A day with no training has a Rest button, and a day of rest is a short line of its own colour
 * with nothing but the weight: training added to it ends the rest.
 */
function SportDay({ page, section, store, lang, numbers, day, first, made, used, t }: DayProps) {
  const [year, month, date] = day.split("-").map(Number);
  const dateText = `${date}.${month}.${year}`;
  const fields = section.fields ?? [];
  const value = (field: string) => store.sheet.get(page.id, day, field);
  // Columns added by a click: shown while empty, until the cursor leaves the line.
  const [added, setAdded] = useState<string[]>([]);
  // After "+": the buttons that add a column, in its place.
  const [choosing, setChoosing] = useState(false);
  const line = useRef<HTMLDivElement>(null);
  // Where the cursor goes once the line is drawn again: a column's box, or "+" for the first
  // button that adds one.
  const next = useRef("");
  const lookNow = (): Look => {
    const rest = dayOff(value(TRAINING));
    const shown = fields.filter((f) => value(f.id) !== "" || added.includes(f.id)).map((f) => f.id);
    return {
      rest,
      offer: !rest && !fields.some((f) => trains(f) && shown.includes(f.id)),
      shown,
    };
  };
  // While the cursor is in the line, the line keeps the look it had when the cursor came, so no
  // box comes or goes under the cursor: a box typed empty stays, and "rest" typed by hand
  // shortens the line once the cursor leaves it. Null while the cursor is elsewhere.
  const [held, setHeld] = useState<Look | null>(null);
  const { rest, offer, shown } = held ?? lookNow();
  const missing = fields.filter((f) => !shown.includes(f.id) || (rest && f.id === TRAINING));
  // A word that looks mistyped, once the cursor has left the line: not while it is typed.
  const typos =
    held === null && used
      ? fields.flatMap((field) =>
          rest && field.id === TRAINING
            ? []
            : typosIn(value(field.id), used).map((typo) => ({ field, ...typo })),
        )
      : [];

  // As soon as the line is drawn: Safari takes the cursor away from a button that is clicked, and
  // the line would close before a later effect gave it back.
  useLayoutEffect(() => {
    if (!next.current) return;
    const target =
      next.current === "+"
        ? line.current?.querySelector<HTMLElement>(".add-field")
        : line.current?.querySelector<HTMLElement>(
            `[data-field="${CSS.escape(next.current)}"] .cell`,
          );
    next.current = "";
    target?.focus();
  });

  const mark = (training: string) => {
    store.set(page.id, day, TRAINING, training);
    setHeld(null);
  };
  const leave = () => {
    if (line.current?.contains(document.activeElement)) return;
    setHeld(null);
    setAdded([]);
    setChoosing(false);
  };
  const add = (field: JournalField) => {
    next.current = field.id;
    if (rest && trains(field)) {
      store.set(page.id, day, TRAINING, "");
      setHeld(null);
    } else {
      setHeld(
        (look) =>
          look && {
            ...look,
            offer: look.offer && !trains(field),
            shown: [...look.shown, field.id],
          },
      );
    }
    setAdded((ids) => [...ids, field.id]);
    setChoosing(false);
  };
  const restLabel = `${t.rest} ${dateText}`;
  // Where things go: "--at" is the column on a wide screen. On a phone the numbers share the
  // date's line, the first by the date and the last at the right ("--phone-at"), and what was
  // trained takes lines of its own under them.
  const counted = fields.filter((f) => f.type === "number");
  const phoneAt = (field: JournalField) => {
    const i = counted.indexOf(field);
    return i < 0 ? undefined : i === 0 ? "2" : i === counted.length - 1 ? "4" : "3";
  };
  const restPlace = {
    "--at": String(fields.findIndex((f) => f.id === TRAINING) + 2),
    "--phone-at": counted[0] && shown.includes(counted[0].id) ? "3" : "2 / 4",
  };
  return (
    <div
      ref={line}
      class={`day sport${first ? " first" : ""}${rest ? " rest" : ""}`}
      onFocusIn={(e) => {
        if (held === null && typedIn(e.target)) setHeld(lookNow());
      }}
      onFocusOut={(e) => {
        // Not while the cursor goes to a box or to the buttons just put out.
        if (next.current || e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        if (pressed) addEventListener("pointerup", () => setTimeout(leave), { once: true });
        else setTimeout(leave);
      }}
    >
      <span class="date">
        {WEEKDAYS[lang][new Date(year, month - 1, date).getDay()]} {date}
      </span>
      {rest && (
        <button
          type="button"
          class="rest-day"
          style={restPlace}
          aria-pressed="true"
          aria-label={restLabel}
          onClick={() => mark("")}
        >
          {t.rest}
        </button>
      )}
      {fields.map(
        (field, i) =>
          shown.includes(field.id) &&
          !(rest && field.id === TRAINING) && (
            <Box
              key={field.id}
              page={page}
              field={field}
              day={day}
              store={store}
              numbers={numbers}
              label={(f) => `${f.label} ${dateText}`}
              hints
              kind={field.type === "number" ? undefined : i}
              place={{ "--at": String(i + 2), "--phone-at": phoneAt(field) }}
            />
          ),
      )}
      {offer && (
        <button
          type="button"
          class="rest-day"
          style={restPlace}
          aria-pressed="false"
          aria-label={restLabel}
          onClick={() => mark(t.rest)}
        >
          {t.rest}
        </button>
      )}
      {missing.length > 0 &&
        (first || choosing ? (
          <span class="add-fields">
            {missing.map((field) => (
              <button
                key={field.id}
                type="button"
                class={`add-field${field.type === "number" ? "" : ` kind-${fields.indexOf(field)}`}`}
                aria-label={t.addField(field.label, dateText)}
                onClick={() => add(field)}
              >
                + {field.label}
              </button>
            ))}
          </span>
        ) : (
          <button
            type="button"
            class="add"
            aria-label={t.addTo(dateText)}
            onClick={() => {
              next.current = "+";
              setChoosing(true);
            }}
          >
            +
          </button>
        ))}
      {typos.length > 0 && (
        <p class="typos">
          {typos.map(({ field, word, fix }) => (
            <button
              key={`${field.id} ${word}`}
              type="button"
              aria-label={`${t.didYouMean(fix)} ${field.label} ${dateText}`}
              onClick={() => store.set(page.id, day, field.id, fixWord(value(field.id), word, fix))}
            >
              {t.didYouMean(fix)}
            </button>
          ))}
        </p>
      )}
      <MadeThatDay page={page} made={made} />
    </div>
  );
}

/** Under a day, the entries made that day: each opens its section, open at that entry. */
function MadeThatDay({ page, made }: { page: Project; made: Made[] | undefined }) {
  if (!made) return null;
  return (
    <p class="made">
      {made.map(({ title, row }) => (
        <a key={row} href={`#${page.id}/${row}`}>
          {title}
        </a>
      ))}
    </p>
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
  /** The colour of its column, in the Sport template's journal. */
  kind?: number;
  /** Its place in a day of Sport (see SportDay). */
  place?: CSSProperties;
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
function Box({ page, field, day, store, numbers, label, hints, kind, place }: BoxProps) {
  return (
    <span
      class={`box ${field.type}${kind === undefined ? "" : ` kind-${kind}`}`}
      style={place}
      data-field={field.id}
    >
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

/** Entries, newest first, under a line that adds one: notes under their titles, or quotes. */
function Notes(props: SectionProps) {
  const { page, section, store, t, all } = props;
  const quotes = section.kind === "quotes";
  const Entry = quotes ? QuoteEditor : EntryEditor;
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
    <section class={quotes ? "quotes" : "notes"}>
      {!all && (
        <h2>
          <a href={address(page, section)}>{section.title}</a>
        </h2>
      )}
      <Entry
        key="add"
        {...props}
        row={adding.current}
        begin={begin}
        label={quotes ? t.newQuote : t.newEntry(section.title)}
        placeholder={section.hint ?? (quotes ? t.quoteHint : t.entryHint)}
        onLeave={() => {
          adding.current = "";
          moved((n) => n + 1);
        }}
      />
      {shown.map((entry) => (
        <Entry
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
          {quotes ? t.allQuotes(entries.length) : t.allEntries(entries.length)}
        </a>
      )}
    </section>
  );
}

/**
 * A quote: its words, in a box that wraps and grows with them, and the day it was written. It
 * has no title and nothing to open: the whole quote is always there.
 */
function QuoteEditor(props: EntryProps) {
  const { page, row, store, lang, numbers, today, t, at, begin, label, placeholder } = props;
  const box = useRef<HTMLDivElement>(null);
  return (
    <div
      class={begin ? "quote new" : "quote"}
      ref={box}
      onFocusIn={() => props.onEnter?.()}
      onFocusOut={(e) => {
        if (box.current?.contains(e.relatedTarget as Node | null)) return;
        props.onLeave?.();
      }}
    >
      <CellInput
        value={row ? store.sheet.get(page.id, row, "text") : ""}
        onChange={(value) => {
          const target = row || begin?.();
          if (target) store.set(page.id, target, "text", value);
        }}
        label={label ?? t.quote}
        placeholder={placeholder}
        numbers={numbers}
        multiline
      />
      {at ? <span class="date">{shortDate(at, lang, today.year)}</span> : null}
    </div>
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
 * An entry: its title, and its text under it, shut until it is opened, so a section reads as a
 * list of titles. The text shows its addresses as links, and is a box to type in while the
 * cursor is in the entry. Both wrap, so nothing is cut off on a phone.
 */
function EntryEditor(props: EntryProps) {
  const { page, row, store, lang, numbers, today, t, at, begin, label, placeholder } = props;
  const title = row ? store.sheet.get(page.id, row, "title") : "";
  const text = row ? store.sheet.get(page.id, row, "text") : "";
  const [inside, setInside] = useState(false);
  // An entry being written is open, and so is one the address opens; one the cursor goes into
  // opens too, and each stays so until shut.
  const [open, setOpen] = useState(!!begin || (!!row && row === props.target));
  const box = useRef<HTMLDivElement>(null);
  const toText = useRef(false);

  const textBox = () => box.current?.querySelector<HTMLElement>(":scope > textarea");

  // Kept until the box is there: a redraw in between, as when the sign loses the cursor, would
  // otherwise use it up.
  useEffect(() => {
    const area = textBox();
    if (!toText.current || !area) return;
    toText.current = false;
    area.focus();
  });

  const set = (col: string) => (value: string) => {
    const target = row || begin?.();
    if (target) store.set(page.id, target, col, value);
  };
  return (
    <div
      class={begin ? "entry new" : "entry"}
      ref={box}
      data-row={row || undefined}
      onFocusIn={(e) => {
        // The sign opens the text to read; a box the cursor goes into opens it to type in.
        const typing = !(e.target as Element).closest(".fold");
        setInside(typing);
        if (typing) setOpen(true);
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
        {!begin && (text || open) ? (
          <button
            type="button"
            class="fold"
            aria-expanded={open}
            aria-label={open ? t.closeEntry(title) : t.openEntry(title)}
            onClick={() => setOpen(!open)}
          >
            {open ? "▾" : "▸"}
          </button>
        ) : (
          <span class="fold" />
        )}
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
      {!open ? null : inside && (title || text || !begin) ? (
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
