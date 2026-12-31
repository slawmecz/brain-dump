import { dayKey } from "../src/core/dates";
import type { Day } from "../src/core/days";
import type { Layout, Page } from "../src/core/layout";
import { Sheet } from "../src/core/sheet";
import { dayOf, pageTables, type Table } from "../src/export/tables";
import type { Value } from "../src/export/xlsx";

/** What the assistant asks to read: a tab, or every tab, between two days (null: no limit). */
export interface Reading {
  tab: string | null;
  from: string | null;
  to: string | null;
}

/** The most text one reading gives the model, about 12,000 tokens. */
export const MOST_READ = 40_000;
/** A long entry is cut here, so that one text can't fill a reading. */
const CELL = 5_000;
/** The values of a text column are counted one by one while there are this few kinds. */
const KINDS = 30;

const CELLS = `SELECT page, row, col, value FROM cells WHERE user = ?1 AND value <> ''`;
const TAB_CELLS = `${CELLS} AND page = ?2`;

const isDay = (value: Value): value is Day => typeof value === "object";
const keyOf = ({ year, month, day }: Day) => dayKey(year, month, day);
const MONTH = /^\d{4}-\d{2}$/;

/** The first and the last day a row of a tab's table speaks of, or null for a row without. */
function spanOf(page: Page, row: Value[]): [string, string] | null {
  const [first] = row;
  if (isDay(first)) return [keyOf(first), keyOf(first)];
  // A year of an item, and a month of a table of months or of a monthly list.
  if ((page.kind === "items" || page.kind === "ledger") && typeof first === "number")
    return [`${first}-01-01`, `${first}-12-31`];
  if (page.kind === "months" || (page.kind === "list" && page.monthly))
    return typeof first === "string" && MONTH.test(first) ? [`${first}-01`, `${first}-31`] : null;
  // A to-do: the days it was added, lifted into NOW and ticked off.
  if (page.kind === "desk") {
    const days = row.filter(isDay).map(keyOf).sort();
    return days.length ? [days[0], days.at(-1)!] : null;
  }
  return null;
}

const shown = (value: Value) => {
  if (isDay(value)) return keyOf(value);
  if (typeof value === "number") return String(value);
  const text = value.replace(/\s*\n\s*/g, " / ");
  return text.length > CELL ? `${text.slice(0, CELL)}…` : text;
};

const round = (n: number) => Number(n.toFixed(2));

/** What the app counts in a column: its entries, the sum of its numbers, values that repeat. */
function counted(name: string, values: Value[]): string {
  const filled = values.filter((v) => v !== "");
  if (!filled.length) return `${name}: nothing`;
  const head = `${name}: ${filled.length} filled`;
  const numbers = filled.filter((v): v is number => typeof v === "number");
  if (numbers.length) {
    const sum = numbers.reduce((a, b) => a + b, 0);
    const others = filled.length - numbers.length;
    return (
      `${head}, sum ${round(sum)}, average ${round(sum / numbers.length)}, ` +
      `least ${Math.min(...numbers)}, most ${Math.max(...numbers)}` +
      (others ? `, ${others} of them not numbers` : "")
    );
  }
  if (filled.some(isDay)) return head;
  const kinds = new Map<string, { text: string; count: number }>();
  for (const v of filled as string[]) {
    const text = v.trim().replace(/\s+/g, " ");
    const kind = kinds.get(text.toLowerCase());
    if (kind) kind.count++;
    else kinds.set(text.toLowerCase(), { text, count: 1 });
  }
  if (kinds.size > KINDS || kinds.size === filled.length) return head;
  const each = [...kinds.values()].sort((a, b) => b.count - a.count);
  return `${head}: ${each.map((k) => `${k.text} ${k.count}`).join(", ")}`;
}

/** The columns of a tab's table that a formula fills: adding them up would mean nothing. */
function computed(page: Page): Set<number> {
  const at = new Set<number>();
  if (page.kind !== "days" && page.kind !== "months" && page.kind !== "list") return at;
  const plain = page.kind === "list" && !page.monthly;
  const own = page.kind === "list" && page.monthly ? (page.monthFields ?? []) : [];
  [...page.fields, ...own].forEach((field, i) => {
    if (field.formula) at.add(plain ? i : i + 1);
  });
  return at;
}

/** A table's rows as text, with its header and the app's counts, in about `most` characters. */
function tableText(page: Page, table: Table, rows: Value[][], range: string, most: number) {
  // A year of items or of money is already what the app counts: the table itself.
  const own = (page.kind === "items" && !table.suffix) || page.kind === "ledger";
  // The first column says which day or month a row is, except in a to-do list or a plain list.
  const keyed = page.kind !== "desk" && !(page.kind === "list" && !page.monthly);
  const formulas = computed(page);
  const counts = own
    ? ""
    : "\nCounted by the app: " +
      table.header
        .map((header, i) =>
          formulas.has(i)
            ? `${header}: a formula works it out in each row`
            : counted(
                header,
                rows.map((row) => row[i] ?? ""),
              ),
        )
        .filter((_, i) => !keyed || i > 0)
        .join("; ") +
      ".";
  // A plain list has no dates: all of it is read, whatever days were asked for.
  const dated = range === "in all" || rows.some((row) => spanOf(page, row));
  const when = dated ? range : "(no dates: all of them)";
  const top = `${table.name}${table.suffix}, ${rows.length} rows ${when}:\n${table.header.join(" | ")}`;
  const lines = rows.map((row) => row.map(shown).join(" | "));
  // When not all rows fit, the newest are kept: they come last.
  let room = most - top.length - counts.length;
  let first = lines.length;
  while (first > 0 && room > lines[first - 1].length) room -= lines[--first].length + 1;
  const note = first ? `\n(${first} older rows left out: ask for fewer days to see them.)` : "";
  return [top, ...lines.slice(first)].join("\n") + note + counts;
}

/**
 * What one tab, or every tab, holds between two days, in the tables the export makes (the
 * labels the owner sees, computed columns, a project's sections), with counts made by the app.
 * Only `user`'s notes are read, and only of tabs the layout shows.
 */
export async function readNotes(
  db: D1Database,
  user: number,
  layout: Layout,
  { tab, from, to }: Reading,
  today: string,
): Promise<{ text: string } | { error: string }> {
  for (const day of [from, to]) {
    if (day !== null && !dayOf(day))
      return { error: `${day} is not a day: give dates as 2027-01-04, or null.` };
  }
  if (from && to && from > to) return { error: `${from} comes after ${to}.` };
  const open = layout.pages.filter((p) => !(p.kind === "project" && p.hidden));
  const pages = tab === null ? open : open.filter((p) => p.id === tab);
  if (!pages.length) {
    const hidden = layout.pages.find((p) => p.id === tab);
    const ids = open.map((p) => p.id).join(", ");
    return {
      error: hidden
        ? `${hidden.title} is hidden: show it again first.`
        : `There is no tab with the id ${tab}. The tabs: ${ids}.`,
    };
  }

  const query = tab === null ? db.prepare(CELLS).bind(user) : db.prepare(TAB_CELLS).bind(user, tab);
  const { results } = await query.all<{ page: string; row: string; col: string; value: string }>();
  const sheet = new Sheet();
  for (const c of results) sheet.set(c.page, c.row, c.col, c.value);

  const range = from || to ? `from ${from ?? "the start"} to ${to ?? "the end"}` : "in all";
  const inRange = (span: [string, string] | null) =>
    !span || ((!from || span[1] >= from) && (!to || span[0] <= to));
  const tables = pages.flatMap((page) =>
    pageTables({ ...layout, pages: [page] }, sheet, dayOf(today)!).map((table) => ({
      page,
      table,
      rows: table.rows.filter((row) => inRange(spanOf(page, row))),
    })),
  );
  const full = tables.filter((t) => t.rows.length);
  const empty = tables.filter((t) => !t.rows.length).map((t) => `${t.table.name}${t.table.suffix}`);
  if (!full.length) {
    const where = tab === null ? "any tab" : pages[0].title;
    return { text: `Nothing written ${range} in ${where}.` };
  }
  // Each table gets an even share of the room, and what a small one leaves goes to the rest.
  let room = MOST_READ;
  const texts = new Map<(typeof full)[number], string>();
  [...full]
    .sort((a, b) => a.rows.length - b.rows.length)
    .forEach((t, i, all) => {
      const text = tableText(t.page, t.table, t.rows, range, room / (all.length - i));
      texts.set(t, text);
      room -= text.length;
    });
  const parts = full.map((t) => texts.get(t)!);
  if (empty.length) parts.push(`Nothing written ${range} in: ${empty.join(", ")}.`);
  return { text: parts.join("\n\n") };
}
