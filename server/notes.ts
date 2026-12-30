import { itemsOf } from "../src/core/items";
import type { Layout, Page } from "../src/core/layout";
import { cellPlace } from "../src/core/place";
import { newRowId, NOTE_LIMIT, Sheet } from "../src/core/sheet";
import { shownBy } from "../src/export/tables";
import { noRoom, takeVersions } from "./allowance";
import { save, type Cell } from "./sync";

/** A note the assistant was asked to write, in the terms its tool uses. */
export interface Entry {
  tab: string;
  row: string;
  column: string;
  value: string;
}

/** A cell the assistant wrote and what it held before, so the app can take it back. */
export interface Written {
  page: string;
  row: string;
  col: string;
  value: string;
  was: string;
}

export type WriteResult = { written: Written[]; text: string } | { error: string };

/** A row the request adds: "new1", or "2027-01/new1" in a list kept per month. */
const NEW_ROW = /^(?:(\d{4}-\d{2})\/)?new(\d{1,2})$/;
/** The most of a note's text the model is shown when it would write over it. */
const SHOWN = 2000;

const ITEM_ROWS = `
  SELECT page, row, col, value FROM cells
  WHERE user = ?1 AND page IN (SELECT value FROM json_each(?2))
    AND col IN ('name', 'group', 'hidden') AND value <> ''`;

const TARGETS = `
  SELECT c.page, c.row, c.col, c.value, c.at
  FROM json_each(?2) AS j
  CROSS JOIN cells AS c ON c.user = ?1
    AND c.page = j.value ->> 'page'
    AND c.row = j.value ->> 'row'
    AND c.col = j.value ->> 'col'`;

const key = (c: { page: string; row: string; col: string }) =>
  `${c.page}\u001f${c.row}\u001f${c.col}`;

const sameName = (a: string, b: string) =>
  a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

const quote = (text: string) => `"${text.length > SHOWN ? `${text.slice(0, SHOWN)}…` : text}"`;

/**
 * Writes notes the owner asked for, through the same save as typing, so every earlier text
 * stays in the history. Only cells the tables show are written, and nothing that holds other
 * text unless `replace` says the owner agreed; then nothing at all is written.
 */
export async function writeNotes(
  db: D1Database,
  user: number,
  layout: Layout,
  entries: Entry[],
  replace: boolean,
  now: number,
): Promise<WriteResult> {
  const pages = new Map(layout.pages.map((p) => [p.id, p]));
  const problems: string[] = [];

  const named = new Set(
    entries
      .filter((e) => !NEW_ROW.test(e.row))
      .map((e) => pages.get(e.tab))
      .filter((p): p is Page => p?.kind === "items" || p?.kind === "ledger")
      .map((p) => p.id),
  );
  const known = new Sheet();
  if (named.size) {
    const { results } = await db
      .prepare(ITEM_ROWS)
      .bind(user, JSON.stringify([...named]))
      .all<{ page: string; row: string; col: string; value: string }>();
    for (const c of results) known.set(c.page, c.row, c.col, c.value);
  }

  const added = new Map<string, string>();
  const cells: (Omit<Cell, "at"> & { asked: string; added: boolean })[] = [];
  for (const entry of entries) {
    const page = pages.get(entry.tab);
    if (!page) {
      problems.push(`There is no tab with the id ${entry.tab}.`);
      continue;
    }
    const row = rowOf(page, entry);
    if (typeof row !== "string") {
      problems.push(row.problem);
      continue;
    }
    cells.push({
      page: page.id,
      row,
      col: entry.column,
      value: entry.value,
      asked: entry.row,
      added: NEW_ROW.test(entry.row),
    });
  }

  function rowOf(page: Page, entry: Entry): string | { problem: string } {
    const fresh = NEW_ROW.exec(entry.row);
    if (fresh) {
      const [, month] = fresh;
      if (page.kind !== "list" && page.kind !== "items" && page.kind !== "ledger")
        return { problem: `Rows of ${page.title} are dates or months, not new rows.` };
      if (page.kind === "list" && !!page.monthly !== !!month)
        return {
          problem: page.monthly
            ? `${page.title} is kept per month: give the month, as in 2027-01/new1.`
            : `${page.title} is not kept per month: a new row is new1.`,
        };
      if (page.kind !== "list" && month) return { problem: `A new item is new1, with no month.` };
      const slot = `${page.id}\u001f${entry.row}`;
      let id = added.get(slot);
      if (!id) {
        do id = newRowId(now);
        while ([...added.values()].includes(id) || known.rows(page.id).has(id));
        added.set(slot, id);
      }
      return month ? `${month}/${id}` : id;
    }
    if (page.kind === "list") {
      if (page.monthly && /^\d{4}-\d{2}$/.test(entry.row)) return entry.row;
      const example = page.monthly ? "2027-01/new1" : "new1";
      return {
        problem: `Rows already in ${page.title} can't be changed; a new row is ${example}.`,
      };
    }
    if (page.kind !== "items" && page.kind !== "ledger") return entry.row;
    const items = itemsOf(page, known);
    const found = items.filter((item) => sameName(item.name, entry.row));
    if (found.length === 1) return found[0].id;
    if (found.length > 1)
      return { problem: `More than one item in ${page.title} is called ${entry.row}.` };
    const names = items.map((item) => item.name).filter(Boolean);
    return {
      problem:
        `There is no item called ${entry.row} in ${page.title}. ` +
        (names.length ? `Its items: ${names.join(", ")}.` : "It has no items yet."),
    };
  }

  const shown = shownBy(layout, known);
  const seen = new Set<string>();
  for (const cell of cells) {
    const page = pages.get(cell.page)!;
    const where = `${page.title}, row ${cell.asked}, column ${cell.col}`;
    if (seen.has(key(cell))) problems.push(`${where} is written twice.`);
    seen.add(key(cell));
    if (cell.value.length > NOTE_LIMIT) problems.push(`The text for ${where} is too long.`);
    const itemColumn = page.kind === "items" || page.kind === "ledger";
    if (
      !shown(cell) ||
      (itemColumn && (cell.col === "order" || cell.col === "show")) ||
      (cell.added && cell.col === "group" && !cell.value)
    ) {
      problems.push(`${where} is not a place for a note: check the row and the column.`);
    }
  }
  for (const [slot, id] of added) {
    const page = pages.get(slot.split("\u001f")[0])!;
    const mine = cells.filter((c) => c.page === page.id && c.row.split("/").at(-1) === id);
    if (!mine.some((c) => c.value)) problems.push(`A new row in ${page.title} needs some text.`);
    if (page.kind !== "list" && !mine.some((c) => c.col === "name" && c.value.trim()))
      problems.push(`A new item in ${page.title} needs a name: an entry in the column name.`);
  }
  if (problems.length) return { error: `Nothing was written. ${problems.join(" ")}` };

  const old = cells.filter((c) => !c.added);
  const before = new Map<string, { value: string; at: number }>();
  if (old.length) {
    const { results } = await db
      .prepare(TARGETS)
      .bind(user, JSON.stringify(old.map(({ page, row, col }) => ({ page, row, col }))))
      .all<Cell>();
    for (const c of results) before.set(key(c), { value: c.value, at: c.at });
  }

  // The sheet as it will be, so the places are named as the owner sees them.
  const after = new Sheet();
  for (const page of named) {
    for (const [row, values] of known.rows(page)) {
      for (const [col, value] of values) after.set(page, row, col, value);
    }
  }
  for (const c of cells) after.set(c.page, c.row, c.col, c.value);
  const place = (c: { page: string; row: string; col: string }) =>
    cellPlace(layout, after, c, layout.lang);

  const taken = cells.filter((c) => {
    const was = before.get(key(c))?.value ?? "";
    return was !== "" && was !== c.value;
  });
  if (taken.length && !replace) {
    return {
      error:
        "Nothing was written. These cells already hold other text: " +
        taken.map((c) => `${place(c)}: ${quote(before.get(key(c))!.value)}`).join("; ") +
        ". Tell the owner what is there and ask whether to replace it or add to it.",
    };
  }

  const changes = cells.filter((c) => (before.get(key(c))?.value ?? "") !== c.value);
  if (!changes.length) return { written: [], text: "Those notes already say that." };
  const saved: Cell[] = changes.map(({ page, row, col, value }) => ({
    page,
    row,
    col,
    value,
    // A version of its own, also when a device's clock put the last edit a moment ahead.
    at: Math.max(now, (before.get(key({ page, row, col }))?.at ?? 0) + 1),
  }));
  // The same allowance as a device's edits (see allowance.ts).
  const kept = await db
    .prepare(`SELECT stored, room FROM users WHERE id = ?`)
    .bind(user)
    .first<{ stored: number; room: number | null }>();
  if (kept && noRoom(kept)) {
    return {
      error: "Nothing was written: this account has no more room on the server. Tell the owner.",
    };
  }
  if (!(await takeVersions(db, user, saved, now))) {
    return {
      error:
        "Nothing was written: the account has saved as much as it may today. Tell the owner to try again tomorrow.",
    };
  }
  await save(db, user, saved);

  return {
    written: changes.map(({ page, row, col, value }) => ({
      page,
      row,
      col,
      value,
      was: before.get(key({ page, row, col }))?.value ?? "",
    })),
    text:
      "Written: " +
      changes.map((c) => `${place(c)}: ${c.value ? quote(c.value) : "cleared"}`).join("; ") +
      ".",
  };
}
