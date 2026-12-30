import { dayKey, type Lang } from "./dates.ts";
import type { Day } from "./days.ts";
import type { Layout } from "./layout.ts";
import { weekOf } from "./project.ts";
import type { Sheet } from "./sheet.ts";
import { parseNumber } from "./values.ts";

/** The journal column the desk adds up for the week, in every project that has one. */
export const HOURS = "hours";

export interface Task {
  row: string;
  task: string;
  /** The day it was lifted into NOW; "" when it is not there. */
  now: string;
  /** The day it was ticked off; "" while it is still to do. */
  done: string;
}

/**
 * The desk's tasks: the ones lifted into NOW, the others still to do and the ones ticked off
 * today, oldest first, then the ones ticked off on other days, the latest day first. A row
 * without text is no task, except `keep`, the one being typed again, which keeps its place.
 */
export function tasksOf(sheet: Sheet, desk: string, today: Day, keep = "") {
  const day = dayKey(today.year, today.month, today.day);
  const found = new Map<string, Task>();
  for (const [row, cells] of sheet.rows(desk)) {
    const task = cells.get("task") ?? "";
    if (task || row === keep) {
      found.set(row, { row, task, now: cells.get("now") ?? "", done: cells.get("done") ?? "" });
    }
  }
  if (keep && !found.has(keep)) found.set(keep, { row: keep, task: "", now: "", done: "" });
  const tasks = [...found.values()].sort((a, b) => (a.row < b.row ? -1 : 1));
  return {
    now: tasks.filter((t) => !t.done && t.now),
    open: tasks.filter((t) => !t.done && !t.now),
    doneToday: tasks.filter((t) => t.done === day),
    doneEarlier: tasks
      .filter((t) => t.done && t.done !== day)
      .sort((a, b) => (a.done === b.done ? 0 : a.done < b.done ? 1 : -1)),
  };
}

/** The hours of each day of this week, Monday first, over every shown project's journal. */
export function weekHours(layout: Layout, sheet: Sheet, today: Day, lang: Lang) {
  const projects = layout.pages.filter(
    (page) =>
      page.kind === "project" &&
      !page.hidden &&
      page.sections.some(
        (s) =>
          s.kind === "journal" &&
          !s.hidden &&
          s.fields?.some((f) => f.id === HOURS && f.type === "number"),
      ),
  );
  const days = weekOf(today).map((key) => ({
    key,
    hours: projects.reduce(
      (sum, page) => sum + (parseNumber(sheet.get(page.id, key, HOURS), lang) ?? 0),
      0,
    ),
  }));
  return { days, total: days.reduce((sum, day) => sum + day.hours, 0) };
}

/** The week's number as calendars print it: weeks start on Monday, week 1 holds 4 January. */
export function weekNumber({ year, month, day }: Day): number {
  const date = new Date(Date.UTC(year, month - 1, day));
  // The Thursday of the same week decides the year the week belongs to.
  date.setUTCDate(date.getUTCDate() + 3 - ((date.getUTCDay() + 6) % 7));
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.floor((date.getTime() - start) / 86_400_000 / 7) + 1;
}
