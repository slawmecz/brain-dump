import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Layout } from "../src/core/layout";
import { newRowId } from "../src/core/sheet";
import { MOST_READ, readNotes, type Reading } from "./read";
import { signUp, testApp } from "./test-helpers";

const tables: Layout = {
  v: 1,
  lang: "pl",
  fontSize: 20,
  pages: [
    {
      id: "log",
      kind: "days",
      title: "Praca",
      fields: [
        { id: "hours", label: "Godz.", type: "number" },
        { id: "note", label: "Notatka" },
        { id: "total", label: "Razem", formula: "hours", running: true },
      ],
    },
    { id: "sport", kind: "items", title: "Sport" },
    { id: "notes", kind: "list", title: "Notatki", fields: [{ id: "text", label: "Treść" }] },
  ],
};

const projects: Layout = {
  v: 1,
  lang: "pl",
  fontSize: 20,
  pages: [
    { id: "desk", kind: "desk", title: "Biurko" },
    {
      id: "gym",
      kind: "project",
      title: "Sport",
      sections: [
        {
          id: "log",
          title: "Dziennik",
          kind: "journal",
          fields: [
            { id: "training", label: "Trening", type: "text" },
            { id: "run", label: "Bieg", type: "number", unit: "km", total: "sum" },
          ],
        },
        { id: "records", title: "Rekordy", kind: "notes" },
        { id: "plans", title: "Plany", kind: "notes", hidden: true },
      ],
    },
    {
      id: "garden",
      kind: "project",
      title: "Ogród",
      hidden: true,
      sections: [{ id: "ideas", title: "Pomysły", kind: "notes" }],
    },
  ],
};

/** Page, row, column, text. */
type Seed = [string, string, string, string][];

const at = (day: string) => Date.parse(`${day}T09:00:00Z`);

const work: Seed = [
  ["log", "2027-01-03", "hours", "6"],
  ["log", "2027-01-03", "note", "biuro"],
  ["log", "2027-01-04", "hours", "7"],
  ["log", "2027-01-04", "note", "Dentysta 9:00"],
  ["log", "2027-01-05", "hours", "8"],
  ["log", "2027-01-05", "note", "biuro"],
  ["log", "2027-02-01", "hours", "5"],
  ["sport", "legs", "name", "Nogi"],
  ["sport", "run", "name", "Bieg"],
  ["sport", "legs", "2026-12-30", "×"],
  ["sport", "legs", "2027-01-04", "×"],
  ["sport", "run", "2027-01-05", "×"],
  ["sport", "legs", "2027-01-06", "×"],
  ["notes", "a1", "text", "Zadzwonić do Adama\nw sprawie auta"],
];

const record = `records/${newRowId(at("2027-01-05"))}`;

const training: Seed = [
  ["gym", "2027-01-04", "training", "nogi"],
  ["gym", "2027-01-04", "run", "5"],
  ["gym", "2027-01-06", "training", "Nogi "],
  ["gym", "2027-01-07", "run", "7.5"],
  ["gym", "2027-02-02", "training", "plecy"],
  ["gym", record, "title", "Martwy ciąg"],
  ["gym", record, "text", "120 kg"],
  ["gym", `plans/${newRowId(at("2027-01-05"))}`, "title", "Plan ukryty"],
  ["desk", newRowId(at("2027-01-02")), "task", "Kupić buty"],
  ["garden", `ideas/${newRowId(at("2027-01-05"))}`, "title", "Róże"],
];

async function setup(layout: Layout, seed: Seed, email = "anna@example.com") {
  const t = testApp();
  const { browser, user } = await signUp(t, email);
  await browser.json("/layout", { base: 0, layout });
  await browser.json("/sync", {
    app: 4,
    user: user.id,
    cursor: 0,
    layoutVersion: 1,
    cells: seed.map(([page, row, col, value]) => ({ page, row, col, value, at: t.clock.now })),
    now: t.clock.now,
  });
  const read = (reading: Partial<Reading>) =>
    readNotes(
      env.DB,
      user.id,
      layout,
      { tab: null, from: null, to: null, ...reading },
      "2027-01-31",
    );
  return { user, read };
}

const text = async (result: Promise<{ text: string } | { error: string }>) => {
  const done = await result;
  if (!("text" in done)) throw new Error(done.error);
  return done.text;
};

describe("notes read for the assistant", () => {
  it("are a tab's rows between two days, as the owner sees them, with the app's counts", async () => {
    const { read } = await setup(tables, work);
    expect(await text(read({ tab: "log", from: "2027-01-04", to: "2027-01-31" }))).toBe(
      "Praca, 2 rows from 2027-01-04 to 2027-01-31:\n" +
        "Data | Godz. | Notatka | Razem\n" +
        "2027-01-04 | 7 | Dentysta 9:00 | 13\n" +
        "2027-01-05 | 8 | biuro | 21\n" +
        "Counted by the app: Godz.: 2 filled, sum 15, average 7.5, least 7, most 8; " +
        "Notatka: 2 filled; Razem: a formula works it out in each row.",
    );
  });

  it("count each item's days, and give the year of items as the app shows it", async () => {
    const { read } = await setup(tables, work);
    const sport = await text(read({ tab: "sport", from: "2027-01-01", to: "2027-01-31" }));
    expect(sport).toContain(
      "Sport (dni), 3 rows from 2027-01-01 to 2027-01-31:\n" +
        "Data | Pozycja | Wpis\n" +
        "2027-01-04 | Nogi | ×\n" +
        "2027-01-05 | Bieg | ×\n" +
        "2027-01-06 | Nogi | ×\n" +
        "Counted by the app: Pozycja: 3 filled: Nogi 2, Bieg 1; Wpis: 3 filled: × 3.",
    );
    // The year table of 2027 only: 2026 has the day of 30 December, out of the days asked.
    expect(sport).toContain("Sport, 2 rows from 2027-01-01 to 2027-01-31:");
    expect(sport).not.toMatch(/^2026 \|/m);
    expect(sport).not.toContain("2026-12-30");
  });

  it("are a whole project with its shown sections, and the desk's to-do list", async () => {
    const { read } = await setup(projects, training);
    const gym = await text(read({ tab: "gym", from: "2027-01-01", to: "2027-01-31" }));
    expect(gym).toContain(
      "Sport (Dziennik), 3 rows from 2027-01-01 to 2027-01-31:\n" +
        "Data | Trening | Bieg (km)\n" +
        "2027-01-04 | nogi | 5\n" +
        "2027-01-06 | Nogi  | \n" +
        "2027-01-07 |  | 7.5\n" +
        "Counted by the app: Trening: 2 filled: nogi 2; " +
        "Bieg (km): 2 filled, sum 12.5, average 6.25, least 5, most 7.5.",
    );
    expect(gym).toContain(
      "Sport (Rekordy), 1 rows from 2027-01-01 to 2027-01-31:\nData | Tytuł | Treść\n" +
        "2027-01-05 | Martwy ciąg | 120 kg",
    );
    expect(gym).not.toContain("plecy");
    expect(gym).not.toContain("Plan ukryty");
    expect(await text(read({ tab: "desk" }))).toContain("Kupić buty | 2027-01-02 |  | ");
  });

  it("are every shown tab when no tab is named, and say which hold nothing", async () => {
    const { read } = await setup(tables, work);
    const day = await text(read({ from: "2027-01-04", to: "2027-01-04" }));
    expect(day).toContain("2027-01-04 | 7 | Dentysta 9:00 | 13");
    expect(day).toContain("2027-01-04 | Nogi | ×");
    // A list has no dates: all of it is read.
    expect(day).toContain(
      "Notatki, 1 rows (no dates: all of them):\nTreść\nZadzwonić do Adama / w sprawie auta",
    );
    const projectDay = await setup(projects, training, "ola@example.com");
    const quiet = await text(projectDay.read({ from: "2027-03-01", to: "2027-03-31" }));
    expect(quiet).toBe("Nothing written from 2027-03-01 to 2027-03-31 in any tab.");
  });

  it("never are another account's, nor a hidden project's", async () => {
    const { user, read } = await setup(tables, work);
    await env.DB.prepare(
      `INSERT INTO cells (user, page, row, col, value, at, seq)
       VALUES (?, 'log', '2027-01-04', 'note', 'Cudza notatka', 1, 1)`,
    )
      .bind(user.id + 1)
      .run();
    const log = await text(read({ tab: "log" }));
    expect(log).toContain("Dentysta 9:00");
    expect(log).not.toContain("Cudza notatka");
    expect(await text(read({}))).not.toContain("Cudza notatka");

    const other = await setup(projects, training, "ola@example.com");
    expect(await other.read({ tab: "garden" })).toEqual({
      error: "Ogród is hidden: show it again first.",
    });
    expect(await text(other.read({}))).not.toContain("Róże");
    expect(await other.read({ tab: "nope" })).toEqual({
      error: "There is no tab with the id nope. The tabs: desk, gym.",
    });
  });

  it("refuse days that aren't days", async () => {
    const { read } = await setup(tables, work);
    expect(await read({ tab: "log", from: "2027-02-30" })).toEqual({
      error: "2027-02-30 is not a day: give dates as 2027-01-04, or null.",
    });
    expect(await read({ tab: "log", from: "2027-02-01", to: "2027-01-01" })).toEqual({
      error: "2027-02-01 comes after 2027-01-01.",
    });
  });

  it("keep the newest rows when they don't all fit, and still count every one", async () => {
    const { user, read } = await setup(tables, []);
    const days = Array.from({ length: 400 }, (_, i) =>
      new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
    );
    await env.DB.batch(
      days.map((day, i) =>
        env.DB.prepare(
          `INSERT INTO cells (user, page, row, col, value, at, seq) VALUES (?, 'log', ?, 'note', ?, 1, ?)`,
        ).bind(user.id, day, `${day} ${"długa notatka ".repeat(14)}`, i + 1),
      ),
    );
    const log = await text(read({ tab: "log" }));
    expect(log.length).toBeLessThanOrEqual(MOST_READ + 200);
    expect(log).toContain(`${days.at(-1)} | `);
    expect(log).not.toContain(`${days[0]} | `);
    expect(log).toMatch(/\n\(\d+ older rows left out: ask for fewer days to see them\.\)\n/);
    expect(log).toContain("Notatka: 400 filled");
  });
});
