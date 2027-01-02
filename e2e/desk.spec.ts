import { expect, test, type Page } from "@playwright/test";
import { openNewProject, projectsNotebook, sentToServer, tabLink } from "./helpers.ts";

const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const addLine = (page: Page) => box(page, "Nowe zadanie");

/** The tasks of a part of the desk, as they stand there. */
const tasks = (page: Page, part: "now" | "open") =>
  page
    .locator(part === "now" ? ".tasks ul.now textarea" : ".tasks ul:not(.now):not(.done) textarea")
    .evaluateAll((boxes) => boxes.map((box) => (box as HTMLTextAreaElement).value));

async function addTasks(page: Page, ...texts: string[]) {
  await addLine(page).click();
  for (const text of texts) {
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
}

test("a task is added with Enter, lifted into NOW, ticked off, and all of it is kept", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  const sent = sentToServer(page, "Run the ablation");
  await addTasks(page, "Read the aliasing paper", "Ask about GPU hours", "Run the ablation");
  // Enter leaves the cursor in the add line, for the next task.
  await expect(addLine(page)).toBeFocused();
  await expect(addLine(page)).toHaveValue("");
  await sent;
  expect(await tasks(page, "open")).toEqual([
    "Read the aliasing paper",
    "Ask about GPU hours",
    "Run the ablation",
  ]);
  await expect(page.getByRole("heading", { level: 2, name: /^Do zrobienia/ })).toHaveText(
    "Do zrobienia 3",
  );

  await page.getByRole("button", { name: "Teraz: Run the ablation" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Teraz", exact: true })).toBeVisible();
  expect(await tasks(page, "now")).toEqual(["Run the ablation"]);
  // Large enough to read from across the room.
  const size = await page
    .locator(".tasks ul.now textarea")
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(size).toBeGreaterThanOrEqual(24);

  // A task ticked off goes out of sight, under a heading that opens it.
  const tick = page.getByRole("button", { name: "Zrobione: Read the aliasing paper" });
  const done = page.locator(".done-tasks summary");
  await tick.click();
  await expect(done).toHaveText("Zrobione 1");
  await expect(page.locator(".tasks .done-text")).toHaveCount(0);
  expect(await tasks(page, "open")).toEqual(["Ask about GPU hours"]);
  await done.click();
  await expect(tick).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".tasks .done-text")).toHaveText(["Read the aliasing paper"]);

  // Shut again after a reload.
  await page.reload();
  await expect(done).toHaveText("Zrobione 1");
  await expect(page.locator(".tasks .done-text")).toHaveCount(0);
  expect(await tasks(page, "now")).toEqual(["Run the ablation"]);
  expect(await tasks(page, "open")).toEqual(["Ask about GPU hours"]);

  // Both can be undone: the circle again, and "later" back from NOW.
  await done.click();
  await tick.click();
  await page.getByRole("button", { name: "Później: Run the ablation" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Teraz", exact: true })).toHaveCount(0);
  await expect(done).toHaveCount(0);
  expect(await tasks(page, "open")).toEqual([
    "Read the aliasing paper",
    "Ask about GPU hours",
    "Run the ablation",
  ]);
});

test("tasks ticked off on any day are kept under one heading that opens them, the latest first", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 29, 12));
  await projectsNotebook(page, baseURL!);
  await addTasks(page, "Renew the library card");
  const ticked = sentToServer(page, "2026-12-29");
  await page.getByRole("button", { name: "Zrobione: Renew the library card" }).click();
  await ticked;

  // The next day one more: both under the shut heading, the newest first once it opens.
  await page.clock.setFixedTime(new Date(2026, 11, 30, 9));
  await page.reload();
  await addTasks(page, "Book the train");
  await page.getByRole("button", { name: "Zrobione: Book the train" }).click();
  const done = page.locator(".done-tasks summary");
  await expect(done).toHaveText("Zrobione 2");
  await expect(page.locator(".tasks .done-text")).toHaveCount(0);

  await done.click();
  await expect(page.locator(".done-tasks .done-text")).toHaveText([
    "Book the train",
    "Renew the library card",
  ]);
  await expect(page.locator(".done-tasks .done-day")).toHaveText(["30 gru", "29 gru"]);

  // Ticked off by mistake: its circle brings it back.
  const back = sentToServer(page, "");
  await page.getByRole("button", { name: "Zrobione: Renew the library card" }).click();
  await expect(done).toHaveText("Zrobione 1");
  expect(await tasks(page, "open")).toEqual(["Renew the library card"]);
  await back;
  await page.reload();
  await expect.poll(() => tasks(page, "open")).toEqual(["Renew the library card"]);
});

test("a task typed again keeps its place, Enter goes on to the add line, an empty one goes", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await addTasks(page, "Read the aliasing paper", "Ask about GPU hours", "Run the ablation");
  const second = page.locator(".tasks ul textarea").nth(1);
  await second.fill("");
  await expect(second).toBeFocused();
  await page.keyboard.type("Ask about TPU hours");
  expect(await tasks(page, "open")).toEqual([
    "Read the aliasing paper",
    "Ask about TPU hours",
    "Run the ablation",
  ]);
  await page.keyboard.press("Enter");
  await expect(addLine(page)).toBeFocused();
  await expect(second).toHaveValue("Ask about TPU hours");

  await second.fill("");
  await page.getByRole("heading", { level: 1 }).click();
  expect(await tasks(page, "open")).toEqual(["Read the aliasing paper", "Run the ablation"]);
});

test("today's line of a project is its journal's own, and the week adds up its hours", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 29, 14, 32));
  await projectsNotebook(page, baseURL!);
  await openNewProject(page);
  await page.getByRole("button", { name: "Sport", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sport" })).toBeVisible();
  await tabLink(page, "Biurko").click();
  await expect(page.locator(".clock")).toHaveText("14:32");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "wtorek, 29 grudnia · tydzień 53",
  );

  await box(page, "Badania: Godziny").fill("2,5");
  await box(page, "Sport: Bieg").fill("5K slow pace");
  await expect(page.locator(".week-total b")).toHaveText("2:30 h");

  await tabLink(page, "Badania").click();
  await expect(box(page, "Godziny 29.12.2026")).toHaveValue("2,5");
  await box(page, "Godziny 28.12.2026").fill("4:30");
  await tabLink(page, "Sport").click();
  await expect(box(page, "Bieg 29.12.2026")).toHaveValue("5K slow pace");

  await tabLink(page, "Biurko").click();
  const week = page.getByRole("list", { name: "Godziny w tym tygodniu" });
  await expect(week.locator(".hours")).toHaveText(["4:30", "2:30", "", "", "", "", ""]);
  await expect(week.locator(".today .weekday")).toHaveText("wt");
  await expect(page.locator(".week-total b")).toHaveText("7:00 h");
});

test("only the clock moves: it turns with the minute, and nothing on the desk animates", async ({
  page,
  baseURL,
}) => {
  await page.clock.install({ time: new Date(2026, 11, 29, 14, 32) });
  await projectsNotebook(page, baseURL!);
  await expect(page.locator(".clock")).toHaveText("14:32");
  await page.clock.runFor("01:00");
  await expect(page.locator(".clock")).toHaveText("14:33");

  await addTasks(page, "Read the aliasing paper");
  await page.getByRole("button", { name: "Teraz: Read the aliasing paper" }).click();
  await page.getByRole("button", { name: "Zrobione: Read the aliasing paper" }).click();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});
