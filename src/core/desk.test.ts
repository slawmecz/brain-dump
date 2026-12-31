import { describe, expect, it } from "vitest";
import { tasksOf, weekHours, weekNumber } from "./desk";
import type { Layout } from "./layout";
import { newRowId, Sheet } from "./sheet";
import { builtInTemplates, projectFrom } from "./starters";

/** A Tuesday. */
const today = { year: 2026, month: 12, day: 29 };

describe("the desk", () => {
  it("splits the tasks into NOW, still to do, ticked off today and ticked off before", () => {
    const sheet = new Sheet();
    const [a, b, c, d, e, f, g] = [1, 2, 3, 4, 5, 6, 7].map((h) =>
      newRowId(Date.UTC(2026, 11, 20, h)),
    );
    sheet.set("desk", b, "task", "Ask about GPU hours");
    sheet.set("desk", a, "task", "Read the aliasing paper");
    sheet.set("desk", c, "task", "Run the ablation");
    sheet.set("desk", c, "now", "2026-12-28");
    // Ticked off today while it was in NOW: done.
    sheet.set("desk", d, "task", "Fix the loader");
    sheet.set("desk", d, "now", "2026-12-29");
    sheet.set("desk", d, "done", "2026-12-29");
    // Ticked off on earlier days: the latest day first.
    sheet.set("desk", e, "task", "Renew the library card");
    sheet.set("desk", e, "done", "2026-12-21");
    sheet.set("desk", g, "task", "Send the draft");
    sheet.set("desk", g, "done", "2026-12-28");
    // Its text was cleared: no task.
    sheet.set("desk", f, "now", "2026-12-29");
    sheet.set("thesis", a, "task", "Another page");

    const tasks = tasksOf(sheet, "desk");
    expect(tasks.now.map((t) => t.task)).toEqual(["Run the ablation"]);
    expect(tasks.open.map((t) => t.task)).toEqual([
      "Read the aliasing paper",
      "Ask about GPU hours",
    ]);
    expect(tasks.done[0]).toEqual({
      row: d,
      task: "Fix the loader",
      now: "2026-12-29",
      done: "2026-12-29",
    });
    expect(tasks.done.map((t) => t.task)).toEqual([
      "Fix the loader",
      "Send the draft",
      "Renew the library card",
    ]);

    // The task being typed again keeps its place, even with no cells left.
    sheet.set("desk", b, "task", "");
    expect(tasksOf(sheet, "desk", b).open.map((t) => t.row)).toEqual([a, b]);
    expect(tasksOf(sheet, "desk").open.map((t) => t.row)).toEqual([a]);
    expect(tasksOf(sheet, "desk", f).now.map((t) => t.row)).toEqual([c, f]);
  });

  it("adds up the hours of this week over the shown projects' journals", () => {
    const templates = builtInTemplates("pl");
    const [research, sport, blank] = templates.map((t, i) => projectFrom(t, `p${i}`));
    const away = { ...projectFrom(templates[0], "away"), hidden: true as const };
    const noJournal = {
      ...projectFrom(templates[2], "nojournal"),
      sections: blank.sections.map((s) =>
        s.kind === "journal" ? { ...s, hidden: true as const } : s,
      ),
    };
    const layout: Layout = {
      v: 1,
      lang: "pl",
      fontSize: 20,
      pages: [
        { id: "desk", kind: "desk", title: "Biurko" },
        research,
        sport,
        blank,
        away,
        noJournal,
      ],
    };
    const sheet = new Sheet();
    sheet.set("p0", "2026-12-27", "hours", "8");
    sheet.set("p0", "2026-12-28", "hours", "2,5");
    sheet.set("p0", "2026-12-29", "hours", "4:30");
    sheet.set("p0", "2026-12-29", "text", "3");
    sheet.set("p0", "2027-01-03", "hours", "1");
    sheet.set("p0", "2027-01-04", "hours", "8");
    sheet.set("p2", "2026-12-29", "hours", "3 h");
    sheet.set("p2", "2026-12-30", "hours", "half a day");
    sheet.set("p1", "2026-12-29", "run", "10");
    sheet.set("away", "2026-12-29", "hours", "5");
    sheet.set("nojournal", "2026-12-29", "hours", "6");

    expect(weekHours(layout, sheet, today, "pl")).toEqual({
      days: [
        { key: "2026-12-28", hours: 2.5 },
        { key: "2026-12-29", hours: 7.5 },
        { key: "2026-12-30", hours: 0 },
        { key: "2026-12-31", hours: 0 },
        { key: "2027-01-01", hours: 0 },
        { key: "2027-01-02", hours: 0 },
        { key: "2027-01-03", hours: 1 },
      ],
      total: 11,
    });
  });

  it("numbers the weeks as calendars do", () => {
    expect(weekNumber(today)).toBe(53);
    expect(weekNumber({ year: 2027, month: 1, day: 1 })).toBe(53);
    expect(weekNumber({ year: 2027, month: 1, day: 4 })).toBe(1);
    expect(weekNumber({ year: 2026, month: 1, day: 1 })).toBe(1);
    expect(weekNumber({ year: 2024, month: 12, day: 31 })).toBe(1);
    expect(weekNumber({ year: 2021, month: 1, day: 3 })).toBe(53);
  });
});
