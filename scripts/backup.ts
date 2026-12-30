// The checks of the scheduled copy (npm run admin -- backup). A copy is checked when it is
// made, so one that is not exact is noticed then, not on the day it is needed.

import type { DatabaseSync } from "node:sqlite";

export interface Cell {
  page: string;
  row: string;
  col: string;
  value: string;
  at: number;
  seq: number;
}

export type Version = Cell & { id: number };

export interface LayoutRow {
  version: number;
  at: number;
  body: string;
}

/** An account's notes as the database stores them. */
export interface Stored {
  /** The account's last change number and layout version, read before its rows. */
  seq: number;
  layout: number;
  layouts: LayoutRow[];
  cells: Cell[];
  history: Version[];
}

export interface Difference {
  table: "layouts" | "cells" | "history";
  /** A layout version, a history id, or a cell as ["page","row","column"]. */
  row: string;
  /** "text": the SQL file holds another text in a row that did not change. */
  problem: "not in the SQL file" | "not in the copy" | "text" | "other";
}

/** What the backup folder keeps about each copy, in summary.json. */
export interface Summary {
  format: "notatki-backup";
  version: 1;
  at: number;
  epoch: string;
  /** The accounts asked for, when the copy is of these only. */
  only?: string[];
  accounts: {
    id: number;
    email: string;
    file: string;
    sha256: string;
    seq: number;
    layout: number;
    cells: number;
    history: number;
    layouts: number;
  }[];
  /** The whole database; not kept with a copy of some accounts only, as it holds all of them. */
  sql: { file: string; sha256: string } | null;
  warnings: string[];
  problems: string[];
}

const DATED = /^(\d{4}-\d{2}-\d{2})(?:-(\d+))?$/;

/** Today's folder: "2027-03-12", or "2027-03-12-2" and so on when there is one already. */
export function folderName(existing: string[], day: string): string {
  const taken = new Set(existing);
  let name = day;
  for (let n = 2; taken.has(name); n++) name = `${day}-${n}`;
  return name;
}

/** The dated folders among these names, newest first. */
export function newestFirst(names: string[]): string[] {
  const order = (name: string) => {
    const [, day, n] = DATED.exec(name)!;
    return { day, n: Number(n ?? 1) };
  };
  return names
    .filter((name) => DATED.test(name))
    .sort((a, b) => {
      const [x, y] = [order(a), order(b)];
      return x.day === y.day ? y.n - x.n : x.day < y.day ? 1 : -1;
    });
}

/** One account as the SQL file has it; null when the file has no such account. */
export function fromSql(db: DatabaseSync, id: number): Stored | null {
  const user = db.prepare("SELECT seq, layout FROM users WHERE id = ?").get(id);
  if (!user) return null;
  const rows = (query: string) => db.prepare(query).all(id) as unknown[];
  return {
    seq: Number(user.seq),
    layout: Number(user.layout),
    layouts: rows("SELECT version, at, body FROM layouts WHERE user = ?") as LayoutRow[],
    cells: rows("SELECT page, row, col, value, at, seq FROM cells WHERE user = ?") as Cell[],
    history: rows(
      "SELECT id, page, row, col, value, at, seq FROM history WHERE user = ?",
    ) as Version[],
  };
}

const place = (c: Cell) => JSON.stringify([c.page, c.row, c.col]);

/**
 * Where the SQL file disagrees with the copy of one account. The SQL file is made after the
 * copy, so a row changed in between is no difference: it then has a later change number.
 */
export function compare(copy: Stored, sql: Stored): Difference[] {
  const out: Difference[] = [];
  const later = (seq: number) => seq > copy.seq;
  check(out, "layouts", copy.layouts, sql.layouts, {
    key: (l) => String(l.version),
    same: (a, b) => a.at === b.at && a.body === b.body,
    sameButText: (a, b) => a.at === b.at,
    changed: () => false, // a saved layout never changes
    added: (l) => l.version > copy.layout,
  });
  check(out, "cells", copy.cells, sql.cells, {
    key: place,
    same: (a, b) => a.seq === b.seq && a.at === b.at && a.value === b.value,
    sameButText: (a, b) => a.seq === b.seq && a.at === b.at,
    changed: (a, b) => b.seq > a.seq && later(b.seq),
    added: (c) => later(c.seq),
  });
  check(out, "history", copy.history, sql.history, {
    key: (h) => String(h.id),
    same: (a, b) =>
      a.seq === b.seq && a.at === b.at && a.value === b.value && place(a) === place(b),
    sameButText: (a, b) => a.seq === b.seq && a.at === b.at && place(a) === place(b),
    // A version grows while someone types on.
    changed: (a, b) =>
      b.seq > a.seq && later(b.seq) && place(a) === place(b) && b.value.startsWith(a.value),
    added: (h) => later(h.seq),
  });
  return out;
}

interface Rules<T> {
  key: (row: T) => string;
  same: (copied: T, other: T) => boolean;
  sameButText: (copied: T, other: T) => boolean;
  changed: (copied: T, other: T) => boolean;
  added: (other: T) => boolean;
}

function check<T>(
  out: Difference[],
  table: Difference["table"],
  copied: T[],
  other: T[],
  rules: Rules<T>,
): void {
  const theirs = new Map(other.map((row) => [rules.key(row), row]));
  for (const row of copied) {
    const that = theirs.get(rules.key(row));
    const problem = !that
      ? "not in the SQL file"
      : rules.same(row, that) || rules.changed(row, that)
        ? null
        : rules.sameButText(row, that)
          ? "text"
          : "other";
    if (problem) out.push({ table, row: rules.key(row), problem });
  }
  const ours = new Set(copied.map(rules.key));
  for (const row of other) {
    if (!ours.has(rules.key(row)) && !rules.added(row)) {
      out.push({ table, row: rules.key(row), problem: "not in the copy" });
    }
  }
}

const COUNTS = {
  seq: "the last change number",
  cells: "the cells",
  history: "the versions",
  layouts: "the layouts",
} as const;

/**
 * What went down since an earlier copy. Nothing is ever deleted, so nothing should. Accounts
 * that could not be copied this time are left out: their own problem says why.
 */
export function wentDown(before: Summary, now: Summary, notCopied = new Set<number>()): string[] {
  const out: string[] = [];
  const accounts = new Map(now.accounts.map((a) => [a.id, a]));
  // A copy of some accounts says nothing about the others.
  const asked = now.only && new Set(now.only);
  for (const was of before.accounts) {
    if (asked && !asked.has(was.email)) continue;
    if (notCopied.has(was.id)) continue;
    const is = accounts.get(was.id);
    if (!is) {
      out.push(`account ${was.id} (${was.email}) is no longer in the database`);
      continue;
    }
    for (const [count, name] of Object.entries(COUNTS) as [keyof typeof COUNTS, string][]) {
      if (is[count] < was[count]) {
        out.push(`account ${was.id}: ${name} went down from ${was[count]} to ${is[count]}`);
      }
    }
  }
  return out;
}

/** Rows read at once, at most. */
export const STEP = 5000;

/**
 * All rows of a query, read a step at a time, each step after the last row of the one before.
 * A step that fails is read again in halves: D1 answers at most 50 MB at once, and a step of
 * long notes, each version whole, can be more than that.
 */
export function inSteps<R>(read: (step: number, last: R | undefined) => R[]): R[] {
  const all: R[] = [];
  let last: R | undefined;
  let step = STEP;
  for (;;) {
    let rows: R[];
    try {
      rows = read(step, last);
    } catch (e) {
      if (step === 1) throw e;
      step = Math.ceil(step / 2);
      continue;
    }
    all.push(...rows);
    if (rows.length < step) return all;
    last = rows.at(-1);
  }
}
