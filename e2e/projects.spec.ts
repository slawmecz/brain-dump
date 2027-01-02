import { expect, test, type Page } from "@playwright/test";
import { dayKey, shortDate } from "../src/core/dates";
import { parseCsv } from "../src/export/test-helpers";
import {
  fillSport,
  onPhone,
  openNewProject,
  projectsNotebook,
  saveCopy,
  saveScreen,
  sentToServer,
  sportBox,
  tabLink,
} from "./helpers.ts";

const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });

/** A journal's box for a day, as the app names it: "Godziny 29.12.2026". */
const dayName = (field: string, date = new Date()) =>
  `${field} ${date.getDate()}.${date.getMonth() + 1}.${date.getFullYear()}`;

const dayBox = (page: Page, field: string, date = new Date()) => box(page, dayName(field, date));

const section = (page: Page, title: string) =>
  page.locator("section", {
    has: page.getByRole("heading", { level: 2, name: new RegExp(`^${title}`) }),
  });

/** The titles of a section's entries, as they stand on the page. */
const titles = (page: Page, title: string) =>
  section(page, title)
    .locator(".entry:not(.new) .entry-head textarea")
    .evaluateAll((boxes) => boxes.map((box) => (box as HTMLTextAreaElement).value));

async function openProject(page: Page, title: string) {
  await tabLink(page, title).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

/** Adds an entry from the add line and leaves it, as when one clicks elsewhere. */
async function addEntry(page: Page, sectionTitle: string, title: string) {
  const add = box(page, `Nowy wpis: ${sectionTitle}`);
  await add.fill(title);
  await add.blur();
  await expect(add).toHaveValue("");
}

test("a journal adds up the month, reads words after a number and marks what it can't read", async ({
  page,
  baseURL,
}) => {
  // A Friday in November first, so the run of that day is an older day under its own month.
  await page.clock.setFixedTime(new Date(2026, 10, 20, 12));
  await projectsNotebook(page, baseURL!, "Sport");
  await openProject(page, "Sport");
  // Words follow the numbers here, so a phone shows its whole keyboard, not the digits alone.
  const november = await sportBox(page, "Bieg 20.11.2026");
  await expect(november).not.toHaveAttribute("inputmode");
  const sent = sentToServer(page, "7 km easy");
  await november.fill("7 km easy");
  await sent;

  await page.clock.setFixedTime(new Date(2026, 11, 29, 12));
  await page.reload();
  await fillSport(page, "Bieg 29.12.2026", "5K slow pace");
  await fillSport(page, "Bieg 28.12.2026", "10");
  await fillSport(page, "Bieg 27.12.2026", "run 5K");
  await fillSport(page, "Waga 29.12.2026", "81,4");
  await fillSport(page, "Waga 28.12.2026", "82");

  await expect(page.getByRole("heading", { level: 2, name: /^Dziennik/ })).toHaveText(
    "Dziennik Grudzień · 15 km · śr. 81,7 kg",
  );
  await expect(page.getByRole("heading", { level: 3 })).toHaveText(["Listopad · 7 km"]);
  await expect(box(page, "Bieg 20.11.2026")).toHaveValue("7 km easy");
  await expect(box(page, "Bieg 27.12.2026")).toHaveAttribute("aria-invalid", "true");
  await expect(box(page, "Bieg 29.12.2026")).not.toHaveAttribute("aria-invalid");
  await expect(page.getByText(/^Na czerwono: nie dodane do miesiąca/)).toBeVisible();
});

test("a line dated after today, as from a time zone ahead, shows above today's", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2027, 0, 1, 12));
  await projectsNotebook(page, baseURL!, "Sport");
  await openProject(page, "Sport");
  const sent = sentToServer(page, "5 km");
  await fillSport(page, "Bieg 1.1.2027", "5 km");
  await sent;

  // This computer is still in the old year.
  await page.clock.setFixedTime(new Date(2026, 11, 31, 20));
  await page.reload();
  const dates = section(page, "Dziennik").locator(".day .date");
  await expect(dates.first()).toHaveText("pt 1");
  await expect(box(page, "Bieg 1.1.2027")).toHaveValue("5 km");
  await expect(dates.nth(1)).toHaveText("cz 31");
  await expect(section(page, "Dziennik").getByRole("heading", { level: 3 }).first()).toHaveText(
    /^Grudzień/,
  );
});

test("a Sport project sums up the weeks and months, the parts trained and the newest records", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2026, 10, 20, 12));
  await projectsNotebook(page, baseURL!, "Sport");
  await openProject(page, "Sport");
  // Nothing written yet: no summary.
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([/^Dziennik/, /^Rekordy/]);
  const sent = sentToServer(page, "83");
  await fillSport(page, "Waga 20.11.2026", "83");
  await sent;

  await page.clock.setFixedTime(new Date(2026, 11, 29, 12));
  await page.reload();
  for (const [day, training, run, weight] of [
    ["21", "plecy i biceps", "", "82"],
    ["23", "Nogi, pośladki", "5K slow pace", ""],
    ["26", "", "10 km", ""],
    ["28", "plecy, biceps", "", "81,6"],
    ["29", "back and biceps, then a long stretch for the shoulders", "run 5K", "81,4"],
  ]) {
    if (training) await fillSport(page, `Trening ${day}.12.2026`, training);
    if (run) await fillSport(page, `Bieg ${day}.12.2026`, run);
    if (weight) await fillSport(page, `Waga ${day}.12.2026`, weight);
  }
  // Entries made in the same millisecond could come in any order.
  for (const [minute, title] of [
    "Wyciskanie 75 kg",
    "Biceps 37 cm",
    "wyciskanie 80 kg",
  ].entries()) {
    await page.clock.setFixedTime(new Date(2026, 11, 29, 12, minute));
    await addEntry(page, "Rekordy", title);
  }

  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    /^Dziennik/,
    "Podsumowanie",
    /^Rekordy/,
  ]);
  const summary = section(page, "Podsumowanie");
  // Each week and month against the one before it; November has a weight but no training.
  // Then the newest record of each exercise.
  await expect(summary.locator(".line > p:first-child")).toHaveText([
    "Ten tydzień · 2 dni treningu · śr. 81,5 kg (-0,5)",
    "Zeszły tydzień · 3 dni treningu · 15 km · śr. 82 kg",
    "Grudzień · 5 dni treningu · 15 km · śr. 81,7 kg (-1,3)",
    "Listopad · 0 dni treningu · śr. 83 kg",
    "Rekordy · wyciskanie 80 kg (29 gru) · Biceps 37 cm (29 gru)",
  ]);
  await expect(summary.locator(".parts")).toHaveText([
    "biceps 2 · back 1 · plecy 1",
    "biceps 1 · nogi 1 · plecy 1 · pośladki 1",
    "biceps 3 · plecy 2 · back 1 · nogi 1 · pośladki 1",
  ]);

  // The journal's own page is for writing: no summary there.
  await page.getByRole("link", { name: "Dziennik", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Dziennik" })).toBeVisible();
  await expect(page.getByText("Podsumowanie")).toHaveCount(0);
});

test("a Sport summary adds up the minutes of each part, and a word typed wrong gets a fix", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 29, 12));
  await projectsNotebook(page, baseURL!, "Sport");
  await openProject(page, "Sport");
  for (const [day, training, run] of [
    ["21", "barki, wiosłowanie 40min", "5 wolno"],
    ["22", "Barki (stabilizacja), wiosłowanie 30 min", "7 wolno"],
    ["23", "wiosłowanie 1 h", ""],
    ["28", "Brki, klatka", "6 wlono"],
  ]) {
    await fillSport(page, `Trening ${day}.12.2026`, training);
    if (run) await fillSport(page, `Bieg ${day}.12.2026`, run);
  }
  const summary = section(page, "Podsumowanie");
  await expect(summary.locator(".parts")).toHaveText([
    "brki 1 · klatka 1",
    "wiosłowanie 130 min · barki 2",
    "wiosłowanie 130 min · barki 2 · brki 1 · klatka 1",
  ]);

  // Not while the cursor is in the line: only once it has left.
  const fixes = page.getByRole("button", { name: /^Czy chodziło o/ });
  await expect(box(page, "Bieg 28.12.2026")).toBeFocused();
  await expect(fixes).toHaveCount(0);
  await page.getByRole("heading", { level: 1, name: "Sport" }).click();
  await expect(fixes).toHaveText(["Czy chodziło o „barki”?", "Czy chodziło o „wolno”?"]);

  await page.getByRole("button", { name: "Czy chodziło o „barki”? Trening 28.12.2026" }).click();
  await expect(box(page, "Trening 28.12.2026")).toHaveValue("Barki, klatka");
  await page.getByRole("button", { name: "Czy chodziło o „wolno”? Bieg 28.12.2026" }).click();
  await expect(box(page, "Bieg 28.12.2026")).toHaveValue("6 wolno");
  await expect(fixes).toHaveCount(0);
  await expect(summary.locator(".parts").last()).toHaveText(
    "barki 3 · wiosłowanie 130 min · klatka 1",
  );
});

test("a day of rest is one click: a short line of its own colour, ended by another click or by training", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 29, 12));
  await projectsNotebook(page, baseURL!, "Sport");
  await openProject(page, "Sport");
  const rest = (day: number) => page.getByRole("button", { name: `Odpoczynek ${day}.12.2026` });
  const line = (day: number) => section(page, "Dziennik").locator(".day", { has: rest(day) });

  // A weight is no training, so that day can still be one of rest; a day of training can't:
  // Rest goes as soon as training is added.
  await fillSport(page, "Waga 28.12.2026", "80,8");
  await expect(rest(28)).toBeVisible();
  const legs = await sportBox(page, "Trening 27.12.2026");
  await expect(rest(27)).toHaveCount(0);
  await legs.fill("nogi");
  await legs.blur();
  await expect(rest(27)).toHaveCount(0);
  await expect(legs).toHaveValue("nogi");

  const sent = sentToServer(page, "Odpoczynek");
  await rest(28).click();
  await sent;
  await expect(rest(28)).toHaveAttribute("aria-pressed", "true");
  // The date, Rest and what the day holds: no empty boxes.
  await expect(line(28).getByRole("textbox")).toHaveCount(1);
  await expect(box(page, "Waga 28.12.2026")).toHaveValue("80,8");
  await expect(line(28)).toHaveCSS("background-color", "rgb(19, 42, 46)");
  await expect(section(page, "Podsumowanie").locator(".line > p:first-child")).toHaveText([
    "Ten tydzień · 0 dni treningu · śr. 80,8 kg",
    "Zeszły tydzień · 1 dzień treningu",
    "Grudzień · 1 dzień treningu · śr. 80,8 kg",
  ]);

  // Typed by hand, rest shortens the line once the cursor leaves it, not while typing.
  const typed = await sportBox(page, "Trening 26.12.2026");
  await typed.pressSequentially("REST");
  await expect(typed).toBeFocused();
  await typed.pressSequentially(" day");
  await expect(typed).toHaveValue("REST day");
  await typed.blur();
  await expect(rest(26)).toHaveAttribute("aria-pressed", "true");
  await expect(box(page, "Trening 26.12.2026")).toHaveCount(0);

  // The weight of a day of rest typed again: the line stays as it is while typed in.
  const weight = box(page, "Waga 28.12.2026");
  await weight.fill("");
  await weight.pressSequentially("80,6");
  await expect(rest(28)).toHaveAttribute("aria-pressed", "true");
  await weight.blur();
  await expect(weight).toHaveValue("80,6");

  await rest(28).click();
  await expect(rest(28)).toHaveAttribute("aria-pressed", "false");
  await expect(box(page, "Trening 28.12.2026")).toHaveCount(0);
  await expect(box(page, "Bieg 28.12.2026")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dodaj do dnia 28.12.2026" })).toBeVisible();
  await expect(box(page, "Waga 28.12.2026")).toHaveValue("80,6");

  await page.reload();
  await expect(rest(26)).toHaveAttribute("aria-pressed", "true");
  await expect(rest(28)).toHaveAttribute("aria-pressed", "false");

  // A day is rest or training: training added to a day of rest ends the rest, the weight stays.
  await rest(28).click();
  await expect(rest(28)).toHaveAttribute("aria-pressed", "true");
  const run = await sportBox(page, "Bieg 28.12.2026");
  await expect(rest(28)).toHaveCount(0);
  await run.fill("5");
  await run.blur();
  await expect(rest(28)).toHaveCount(0);
  await expect(box(page, "Waga 28.12.2026")).toHaveValue("80,6");
  const gym = await sportBox(page, "Trening 26.12.2026");
  await expect(gym).toHaveValue("");
  await expect(rest(26)).toHaveCount(0);
  await gym.fill("klatka");
  await gym.blur();

  await page.reload();
  await expect(box(page, "Bieg 28.12.2026")).toHaveValue("5");
  await expect(box(page, "Trening 26.12.2026")).toHaveValue("klatka");
  await expect(rest(26)).toHaveCount(0);
  await expect(rest(28)).toHaveCount(0);
});

test("a day of Sport shows only what it holds, each column at its place, the rest a click away", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 29, 12));
  await projectsNotebook(page, baseURL!, "Sport");
  await openProject(page, "Sport");
  const journal = section(page, "Dziennik");
  const today = journal.locator(".day.sport").nth(0);
  const yesterday = journal.locator(".day.sport").nth(1);
  const leave = () => page.getByRole("heading", { level: 1 }).click();

  // Nothing written: no box at all. Today's line has a button for each column, the others "+".
  await expect(journal.getByRole("textbox")).toHaveCount(0);
  await expect(today.getByRole("button")).toHaveText([
    "Odpoczynek",
    "+ Trening",
    "+ Bieg",
    "+ Waga",
  ]);
  await expect(yesterday.getByRole("button")).toHaveText(["Odpoczynek", "+"]);

  // A column added and written stays; a run is training, so Rest goes. Numbers are in plain
  // white, what was trained in a colour of its own.
  await page.getByRole("button", { name: "Dodaj: Bieg 29.12.2026" }).click();
  const run = box(page, "Bieg 29.12.2026");
  await expect(run).toBeFocused();
  await run.fill("8 slow");
  await leave();
  await expect(today.getByRole("textbox")).toHaveCount(1);
  await expect(run).toHaveCSS("color", "rgb(238, 241, 239)");
  await expect(today.getByRole("button")).toHaveText(["+ Trening", "+ Waga"]);

  // "+" puts out the buttons of a day, at the first tap even when the line above gets shorter
  // as the cursor leaves it; a box added and left empty goes with the cursor.
  await page.getByRole("button", { name: "Dodaj: Trening 29.12.2026" }).click();
  await expect(box(page, "Trening 29.12.2026")).toBeFocused();
  const more = page.getByRole("button", { name: "Dodaj do dnia 28.12.2026" });
  await (onPhone(page) ? more.tap() : more.click());
  await expect(today.getByRole("textbox")).toHaveCount(1);
  await expect(yesterday.getByRole("button")).toHaveText([
    "Odpoczynek",
    "+ Trening",
    "+ Bieg",
    "+ Waga",
  ]);
  await page.getByRole("button", { name: "Dodaj: Trening 28.12.2026" }).click();
  const training = box(page, "Trening 28.12.2026");
  await expect(training).toBeFocused();
  await leave();
  await expect(training).toHaveCount(0);
  await expect(yesterday.getByRole("button")).toHaveText(["Odpoczynek", "+"]);

  // One more column on a day that has one: the box comes after it, as the columns go.
  await fillSport(page, "Trening 28.12.2026", "plecy, biceps");
  await fillSport(page, "Waga 28.12.2026", "81,6");
  await fillSport(page, "Waga 29.12.2026", "81,2");
  await leave();
  await expect(training).toHaveCSS("color", "rgb(255, 166, 87)");
  const boxes = yesterday.getByRole("textbox");
  await expect(boxes.nth(0)).toHaveAccessibleName("Trening 28.12.2026");
  await expect(boxes.nth(0)).toHaveValue("plecy, biceps");
  await expect(boxes.nth(1)).toHaveAccessibleName("Waga 28.12.2026");
  await expect(boxes.nth(1)).toHaveValue("81,6");

  // Each column has its place and width down the days, the weight at the right. On a phone the
  // dates stand alone on the left and what was trained goes under the numbers, at the first one.
  const place = async (name: string) => (await box(page, name).locator("..").boundingBox())!;
  const [weight28, weight29] = [await place("Waga 28.12.2026"), await place("Waga 29.12.2026")];
  const [run29, trained] = [await place("Bieg 29.12.2026"), await place("Trening 28.12.2026")];
  expect(weight28.x).toBeCloseTo(weight29.x, 0);
  expect(weight28.width).toBeCloseTo(weight29.width, 0);
  expect(run29.x + run29.width).toBeLessThan(weight29.x);
  const date = (await yesterday.locator(".date").boundingBox())!;
  expect(date.x + date.width).toBeLessThan(trained.x);
  if (onPhone(page)) {
    expect(trained.x).toBeCloseTo(run29.x, 0);
    expect(trained.y).toBeGreaterThan(weight28.y + weight28.height);
  } else {
    expect(trained.x + trained.width).toBeLessThan(run29.x);
    expect(trained.width).toBeGreaterThan(run29.width);
  }

  // After a reload as written: the boxes that hold something, nothing empty.
  await page.reload();
  await expect(journal.getByRole("textbox")).toHaveCount(4);
  await expect(run).toHaveValue("8 slow");
  await expect(training).toHaveValue("plecy, biceps");
});

test("a column added from the buttons of a day stays when the pressed button takes no cursor, as in Safari", async ({
  page,
  baseURL,
}) => {
  // In Safari a click puts no cursor on a button, and takes it from where it was.
  await page.addInitScript(() =>
    addEventListener(
      "mousedown",
      (e) => {
        if (!(e.target as Element).closest("button")) return;
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
      },
      true,
    ),
  );
  await page.clock.setFixedTime(new Date(2026, 11, 29, 12));
  await projectsNotebook(page, baseURL!, "Sport");
  await openProject(page, "Sport");
  const yesterday = section(page, "Dziennik").locator(".day.sport").nth(1);

  await page.getByRole("button", { name: "Dodaj do dnia 28.12.2026" }).click();
  await expect(yesterday.getByRole("button")).toHaveText([
    "Odpoczynek",
    "+ Trening",
    "+ Bieg",
    "+ Waga",
  ]);
  await page.getByRole("button", { name: "Dodaj: Waga 28.12.2026" }).click();
  const weight = box(page, "Waga 28.12.2026");
  await expect(weight).toBeFocused();
  await weight.pressSequentially("80,4");
  await page.getByRole("heading", { level: 1 }).click();
  await page.reload();
  await expect(weight).toHaveValue("80,4");
});

test("a new entry keeps the cursor, then goes to the top with its links and under today", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await openProject(page, "Badania");
  const findings = section(page, "Wyniki");
  const add = box(page, "Nowy wpis: Wyniki");
  await add.click();
  await page.keyboard.type("Loader bug");
  await expect(add).toBeFocused();
  await expect(add).toHaveValue("Loader bug");

  // Enter goes on to the text, and the cursor stays there too.
  await page.keyboard.press("Enter");
  const text = findings.getByRole("textbox", { name: "Treść" });
  await expect(text).toBeFocused();
  await page.keyboard.type("Coordinates, see https://example.org/runs/41. Not javascript:alert(1)");
  await expect(text).toBeFocused();
  await expect(text).toHaveValue(
    "Coordinates, see https://example.org/runs/41. Not javascript:alert(1)",
  );

  await page.getByRole("heading", { level: 1 }).click();
  await expect(add).toHaveValue("");
  expect(await titles(page, "Wyniki")).toEqual(["Loader bug"]);
  // Left, the entry shows its title only; the sign before it opens the text and shuts it.
  await expect(findings.locator(".body")).toHaveCount(0);
  await findings.getByRole("button", { name: "Pokaż treść: Loader bug" }).click();
  const fold = findings.getByRole("button", { name: "Ukryj treść: Loader bug" });
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  const link = findings.getByRole("link", { name: "https://example.org/runs/41" });
  await expect(link).toHaveAttribute("href", "https://example.org/runs/41");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(findings.locator(".body a")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 2, name: /^Wyniki/ })).toHaveText("Wyniki");
  await expect(page.locator(".made").getByRole("link", { name: "Loader bug" })).toHaveAttribute(
    "href",
    /^#badania_[a-z0-9]{4}\/wyniki\/[0-9a-z]{13}$/,
  );

  // A click on the text opens it for typing again; a click on the link would open the link.
  await findings.locator(".body").click({ position: { x: 5, y: 5 } });
  await expect(text).toBeFocused();
  await fold.click();
  await expect(findings.getByRole("button", { name: "Pokaż treść: Loader bug" })).toBeVisible();
  await expect(text).toHaveCount(0);
  await expect(findings.locator(".body")).toHaveCount(0);
});

test("an entry keeps its place while it is cleared and typed again, and goes when left empty", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await openProject(page, "Badania");
  await addEntry(page, "Pomysły", "First");
  await addEntry(page, "Pomysły", "Second");
  await expect.poll(() => titles(page, "Pomysły")).toEqual(["Second", "First"]);

  const first = section(page, "Pomysły").getByRole("textbox", { name: "Tytuł" }).nth(1);
  await first.click();
  await first.press("ControlOrMeta+a");
  await first.press("Backspace");
  await expect(first).toBeFocused();
  await page.keyboard.type("Renamed");
  await expect(first).toBeFocused();
  await expect.poll(() => titles(page, "Pomysły")).toEqual(["Second", "Renamed"]);

  await first.press("ControlOrMeta+a");
  await first.press("Backspace");
  await first.blur();
  await expect.poll(() => titles(page, "Pomysły")).toEqual(["Second"]);
});

test("days and entries typed while the server can't be reached stay after a reload and go out later", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await openProject(page, "Badania");
  await page.route("**/api/sync", (route) => route.abort("internetdisconnected"));
  await dayBox(page, "Godziny").fill("3,5");
  await addEntry(page, "Pomysły", "Prune by opacity");
  await expect(page.getByRole("status")).toContainText("Niewysłane zmiany: 2");

  await page.reload();
  await expect(dayBox(page, "Godziny")).toHaveValue("3,5");
  expect(await titles(page, "Pomysły")).toEqual(["Prune by opacity"]);
  // Only the Sport template's journal has a summary of training.
  await expect(page.getByRole("heading", { name: "Podsumowanie" })).toHaveCount(0);

  const sent = sentToServer(page, "Prune by opacity");
  await page.unroute("**/api/sync");
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await sent;
  await expect(page.getByRole("status")).toBeHidden();
});

test("a section opens alone with all its entries, and leads back to its project", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await openProject(page, "Badania");
  for (const n of [1, 2, 3, 4, 5, 6]) await addEntry(page, "Literatura", `Paper ${n}`);
  await expect(page.getByRole("heading", { level: 2, name: /^Literatura/ })).toHaveText(
    "Literatura",
  );
  expect(await titles(page, "Literatura")).toEqual([
    "Paper 6",
    "Paper 5",
    "Paper 4",
    "Paper 3",
    "Paper 2",
  ]);

  await page.getByRole("link", { name: "Wszystkie wpisy (6)" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Literatura" })).toBeVisible();
  await expect(page).toHaveURL(/#badania_[a-z0-9]{4}\/literatura$/);
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);
  await expect(page.locator(".entry:not(.new)")).toHaveCount(6);
  await expect(tabLink(page, "Badania")).toHaveAttribute("aria-current", "page");

  await page.locator(".up").click();
  await expect(page.getByRole("heading", { level: 1, name: "Badania" })).toBeVisible();
  await page.getByRole("link", { name: "Dziennik", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Dziennik" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Wcześniej/ })).toBeVisible();
});

test("an entry's name under its day opens its section with that entry open and in sight", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await openProject(page, "Badania");
  const write = async (title: string, text: string) => {
    const add = box(page, "Nowy wpis: Wyniki");
    await add.fill(title);
    await add.press("Enter");
    await section(page, "Wyniki").getByRole("textbox", { name: "Treść" }).fill(text);
    await page.getByRole("heading", { level: 1 }).click();
  };
  await write("Opacity reset", "Thin parts fade after a reset.");
  const long = Array.from({ length: 30 }, (_, n) => `Step ${n + 1}`).join("\n");
  for (let n = 1; n <= 14; n++) {
    if (n === 10) await write("Run 10", long);
    else await addEntry(page, "Wyniki", `Run ${n}`);
  }

  const link = page.locator(".made").getByRole("link", { name: "Opacity reset" });
  await expect(link).toHaveAttribute("href", /^#badania_[a-z0-9]{4}\/wyniki\/[0-9a-z]{13}$/);
  await link.click();
  await expect(page.getByRole("heading", { level: 1, name: "Wyniki" })).toBeVisible();
  // The oldest of fifteen, at the bottom: open and in sight, while the others stay shut.
  const fold = page.getByRole("button", { name: "Ukryj treść: Opacity reset" });
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  const opened = page.locator(".entry", { has: fold });
  await expect(opened.locator(".body")).toHaveText("Thin parts fade after a reset.");
  await expect(opened).toBeInViewport();
  await expect(page.locator(".entry .body")).toHaveCount(1);
  const scrolled = () => page.locator(".modern-page").evaluate((el) => el.scrollTop);
  expect(await scrolled()).toBeGreaterThan(0);

  // Back on the project, the section's own link starts at its top, every entry shut.
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Badania" })).toBeVisible();
  await page.locator(".outline").getByRole("link", { name: "Wyniki" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Wyniki" })).toBeVisible();
  await expect(page.locator(".entry .body")).toHaveCount(0);
  expect(await scrolled()).toBe(0);

  // One of the newest, which the project page shows as well, opens at the top of the screen.
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Badania" })).toBeVisible();
  await page.locator(".made").getByRole("link", { name: "Run 10" }).click();
  const tenth = page.locator(".entry", {
    has: page.getByRole("button", { name: "Ukryj treść: Run 10" }),
  });
  await expect(tenth.locator(".body")).toContainText("Step 30");
  const fromTop = () =>
    tenth.evaluate(
      (el) =>
        el.getBoundingClientRect().top - el.closest(".modern-page")!.getBoundingClientRect().top,
    );
  await expect.poll(async () => Math.abs(await fromTop())).toBeLessThan(1.5);
});

test("the desk makes a project from a template, or a plain one with Enter, behind one button", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  const name = box(page, "Nazwa nowego projektu");
  const button = page.getByRole("button", { name: "Nowy projekt", exact: true });

  // The desk stays open for months: the name and the templates wait behind one button.
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(name).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sport", exact: true })).toHaveCount(0);
  await button.click();
  await expect(name).toBeFocused();
  await button.click();
  await expect(name).toHaveCount(0);
  await openNewProject(page);

  // Without the server the project is not made, and the desk says so.
  await page.route("**/api/layout", (route) => route.abort("internetdisconnected"));
  await name.fill("Bieganie");
  await page.getByRole("button", { name: "Sport", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Nie udało się dodać projektu. Sprawdź internet i spróbuj jeszcze raz.",
  );
  await expect(page.getByRole("navigation").getByRole("link")).toHaveText(["Biurko", "Badania"]);

  await page.unroute("**/api/layout");
  await page.getByRole("button", { name: "Sport", exact: true }).click();
  await expect(tabLink(page, "Bieganie")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([/^Dziennik/, /^Rekordy/]);

  await tabLink(page, "Biurko").click();
  await expect(name).toHaveCount(0);
  await openNewProject(page);
  await name.fill("Viewer app");
  await name.press("Enter");
  await expect(tabLink(page, "Viewer app")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([/^Dziennik/, /^Notatki/]);

  await page.reload();
  await expect(page.getByRole("navigation").getByRole("link")).toHaveText([
    "Biurko",
    "Badania",
    "Bieganie",
    "Viewer app",
  ]);
});

test("a project of quotes shows each whole, newest first, with the day it was written", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await openNewProject(page);
  await box(page, "Nazwa nowego projektu").fill("Na co dzień");
  await page.getByRole("button", { name: "Cytaty", exact: true }).click();
  await expect(tabLink(page, "Na co dzień")).toHaveAttribute("aria-current", "page");
  // Nothing but quotes: the project's name, and no heading or outline saying it again.
  await expect(page.getByRole("heading", { level: 1, name: "Na co dzień" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);
  await expect(page.locator(".outline")).toHaveCount(0);

  const add = box(page, "Nowy cytat");
  await expect(add).toHaveAttribute("placeholder", "Dodaj cytat");
  await add.click();
  await page.keyboard.type("Kto pyta, nie błądzi.");
  // Enter starts a new line, as for whose words they are.
  await page.keyboard.press("Enter");
  await page.keyboard.type("przysłowie");
  await expect(add).toBeFocused();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(add).toHaveValue("");

  const quotes = box(page, "Cytat");
  const values = () =>
    quotes.evaluateAll((boxes) => boxes.map((b) => (b as HTMLTextAreaElement).value));
  await expect.poll(values).toEqual(["Kto pyta, nie błądzi.\nprzysłowie"]);
  const today = shortDate(Date.now(), "pl", new Date().getFullYear());
  await expect(page.locator(".quote:not(.new) .date")).toHaveText([today]);
  // Nothing to open: the whole quote is there, in a box as tall as its two lines.
  await expect(page.locator(".quote .fold")).toHaveCount(0);
  const height = await quotes.evaluate((b) => b.getBoundingClientRect().height);
  const line = await add.evaluate((b) => b.getBoundingClientRect().height);
  expect(height).toBeGreaterThan(line * 1.6);

  await add.fill("Carpe diem.");
  await add.blur();
  await expect.poll(values).toEqual(["Carpe diem.", "Kto pyta, nie błądzi.\nprzysłowie"]);

  // A quote changes in place; emptied, it keeps its place until the cursor leaves it.
  await quotes.first().fill("Carpe diem, quam minimum credula postero.");
  await quotes.nth(1).fill("");
  await expect.poll(values).toEqual(["Carpe diem, quam minimum credula postero.", ""]);
  await quotes.nth(1).blur();
  await expect.poll(values).toEqual(["Carpe diem, quam minimum credula postero."]);
  await saveScreen(page, "quotes");

  await page.reload();
  await expect.poll(values).toEqual(["Carpe diem, quam minimum credula postero."]);
  await expect(page.locator(".quote:not(.new) .date")).toHaveText([today]);
});

test("a copy on disk has the tasks, the journal and each section as tables, words and all", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!, "Sport");
  await box(page, "Nowe zadanie").fill("Kupić nowe buty");
  await box(page, "Nowe zadanie").press("Enter");
  await page.getByRole("button", { name: "Zrobione: Kupić nowe buty" }).click();
  await openProject(page, "Sport");
  await fillSport(page, dayName("Trening"), "Plecy i biceps");
  await fillSport(page, dayName("Bieg"), "5K slow pace");
  const sent = sentToServer(page, "Wyciskanie 80 kg");
  await addEntry(page, "Rekordy", "Wyciskanie 80 kg");
  await sent;

  await page.getByRole("button", { name: "Więcej", exact: true }).click();
  await page.getByRole("button", { name: "Historia", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Historia" });
  const copy = await saveCopy(page, panel.getByRole("button", { name: "Zapisz kopię na dysk" }));

  const table = (section: string) => {
    const name = [...copy.files.keys()].find((n) => n.endsWith(`-${section}.csv`));
    expect(name).toMatch(/^tabele\/sport_[a-z0-9]+-/);
    return parseCsv(copy.text(name!));
  };
  const now = new Date();
  const today = dayKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
  expect(table("dziennik")).toEqual([
    ["Data", "Trening", "Bieg (km)", "Bieg (jak wpisano)", "Waga (kg)"],
    [today, "Plecy i biceps", "5", "5K slow pace", ""],
  ]);
  expect(table("rekordy")).toEqual([
    ["Data", "Tytuł", "Treść"],
    [today, "Wyciskanie 80 kg", ""],
  ]);
  const tasks = [...copy.files.keys()]
    .filter((n) => n.startsWith("tabele/"))
    .map((n) => parseCsv(copy.text(n)))
    .find(([header]) => header[0] === "Zadanie");
  expect(tasks).toEqual([
    ["Zadanie", "Dodane", "Teraz", "Zrobione"],
    ["Kupić nowe buty", today, "", today],
  ]);
  expect(parseCsv(copy.text("tabele/ukryte.csv"))).toHaveLength(1);
});

test("the structure changes by hand, each change a version History can take back, no note lost", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await openProject(page, "Badania");
  const sent = sentToServer(page, "Loader bug");
  await addEntry(page, "Wyniki", "Loader bug");
  await sent;
  const headings = page.locator(".modern-page").getByRole("heading", { level: 2 });

  await page.getByRole("button", { name: "Więcej", exact: true }).click();
  await page.getByRole("button", { name: "Zmień układ", exact: true }).click();
  await expect(page.getByText(/^Zmieniasz układ/)).toBeVisible();
  // Nothing to type a note into meanwhile.
  await expect(page.getByRole("textbox", { name: /^(Godziny|Notatka|Nowy wpis)/ })).toHaveCount(0);
  const names = () =>
    page
      .locator(".parts-list .name-box")
      .evaluateAll((boxes) => boxes.map((b) => (b as HTMLInputElement).value));

  await box(page, "Nazwa nowej sekcji").fill("Sprzęt");
  await page.getByRole("button", { name: "wpisy", exact: true }).click();
  await expect(box(page, "Nazwa: Sprzęt")).toBeVisible();
  // The project has its journal, so a new section can only hold entries.
  await expect(page.getByRole("button", { name: /^dziennik/ })).toHaveCount(0);
  await box(page, "Nazwa: Pomysły").fill("Pomysły na później");
  await box(page, "Nazwa: Pomysły").press("Enter");
  await expect(box(page, "Nazwa: Pomysły na później")).toBeVisible();
  await page.getByRole("button", { name: "Wyżej: Sprzęt" }).click();
  await expect
    .poll(names)
    .toEqual(["Dziennik", "Wyniki", "Literatura", "Zrozumienie", "Sprzęt", "Pomysły na później"]);
  await expect(page.getByRole("button", { name: "Wyżej: Dziennik" })).toBeDisabled();
  await page.getByRole("button", { name: "Ukryj: Wyniki" }).click();
  await expect(page.getByText("Ukryta. Jej wpisy (1) zostają i wrócą z „pokaż”.")).toBeVisible();
  await page.getByRole("button", { name: "Gotowe" }).click();

  const shown = [/^Dziennik/, /^Literatura/, /^Zrozumienie/, /^Sprzęt/, /^Pomysły na później/];
  await expect(headings).toHaveText(shown);
  await addEntry(page, "Sprzęt", "Nowa karta graficzna");
  await page.reload();
  await expect(headings).toHaveText(shown);
  expect(await titles(page, "Sprzęt")).toEqual(["Nowa karta graficzna"]);

  // The hidden section's entry is in the copy on disk, with what is hidden.
  await page.getByRole("button", { name: "Więcej", exact: true }).click();
  await page.getByRole("button", { name: "Historia", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Historia" });
  const copy = await saveCopy(page, panel.getByRole("button", { name: "Zapisz kopię na dysk" }));
  expect(copy.text("tabele/ukryte.csv")).toContain("Loader bug");

  // Each change is a version, newest first; the layout from before the hiding brings the
  // section back with its entry.
  await panel.getByRole("button", { name: "Układ tabel" }).click();
  const changes = panel.locator(".changes > li");
  await expect(changes).toHaveCount(5);
  await expect(changes.nth(0)).toContainText("Ukryto sekcję »Wyniki« w projekcie »Badania«");
  await expect(changes.nth(1)).toContainText("Zmieniono kolejność sekcji w projekcie »Badania«");
  await expect(changes.nth(2)).toContainText(
    "Zmieniono nazwę sekcji »Pomysły« na »Pomysły na później« w projekcie »Badania«",
  );
  await expect(changes.nth(3)).toContainText("Dodano sekcję »Sprzęt« w projekcie »Badania«");
  await changes.nth(0).getByRole("button", { name: "Przywróć układ sprzed tej zmiany" }).click();
  await panel.getByRole("button", { name: "Tak, przywróć" }).click();
  await expect(panel.getByText(/^Przywrócono układ/)).toBeVisible();
  await expect(headings).toHaveText([/^Dziennik/, /^Wyniki/, ...shown.slice(1)]);
  expect(await titles(page, "Wyniki")).toEqual(["Loader bug"]);
});

test("a project kept as a template starts new projects with its shown sections", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!, "Sport");
  await openProject(page, "Sport");
  await page.getByRole("button", { name: "Więcej", exact: true }).click();
  await page.getByRole("button", { name: "Zmień układ", exact: true }).click();
  await box(page, "Nazwa nowej sekcji").fill("Pomiary");
  await box(page, "Nazwa nowej sekcji").press("Enter");
  await page.getByRole("button", { name: "Ukryj: Rekordy" }).click();
  await page.getByRole("button", { name: "Zapisz jako szablon" }).click();
  await expect(
    page.getByText("Zapisano szablon „Sport 2”. Jest na biurku, przy nowym projekcie."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Gotowe" }).click();

  await tabLink(page, "Biurko").click();
  await openNewProject(page);
  await box(page, "Nazwa nowego projektu").fill("Sport 2027");
  await page.getByRole("button", { name: "Sport 2", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sport 2027" })).toBeVisible();
  await expect(page.locator(".modern-page").getByRole("heading", { level: 2 })).toHaveText([
    /^Dziennik/,
    /^Pomiary/,
  ]);
  await expect(page.getByRole("button", { name: `Dodaj: ${dayName("Trening")}` })).toBeVisible();
});

test("a day holds paragraphs, and a long day stays ten lines high until it is typed in", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await openProject(page, "Badania");
  const today = dayBox(page, "Notatka");
  await today.click();
  await page.keyboard.type("Pierwsza linia");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Druga linia");
  await expect(today).toHaveValue("Pierwsza linia\nDruga linia");

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const day = dayBox(page, "Notatka", yesterday);
  const paragraphs = Array.from({ length: 30 }, (_, i) => `Akapit ${i + 1}: co dziś wyszło.`);
  await day.fill(paragraphs.join("\n\n"));
  await today.click();
  const heights = () => day.evaluate((box) => [box.clientHeight, box.scrollHeight]);
  const [shown, all] = await heights();
  expect(shown).toBeLessThan(all / 3);
  await day.click();
  const [open, full] = await heights();
  expect(open).toBeGreaterThanOrEqual(full - 2);
});

test("a day and an entry take bullet points: a dash starts them, Enter goes on, an empty one ends them, Ctrl+Z takes one back", async ({
  page,
  baseURL,
  browserName,
}) => {
  await projectsNotebook(page, baseURL!);
  await openProject(page, "Badania");
  const today = dayBox(page, "Notatka");
  await today.click();
  await page.keyboard.type("Plan:");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- czytać");
  await page.keyboard.press("Enter");
  await page.keyboard.type("liczyć");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Koniec");
  await expect(today).toHaveValue("Plan:\n• czytać\n• liczyć\nKoniec");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- ");
  await expect(today).toHaveValue("Plan:\n• czytać\n• liczyć\nKoniec\n• ");
  await page.keyboard.press("ControlOrMeta+z");
  if (browserName === "webkit" && process.platform === "darwin") {
    // On a Mac, WebKit takes back the whole run of typing at once, the bullet with it, and
    // Cmd+Shift+Z gives it all back.
    await expect(today).toHaveValue("");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(today).toHaveValue("Plan:\n• czytać\n• liczyć\nKoniec\n• ");
  } else {
    await expect(today).toHaveValue("Plan:\n• czytać\n• liczyć\nKoniec\n-");
  }

  // A browser that cannot type for the page still makes them.
  await page.evaluate(() => {
    document.execCommand = () => false;
  });
  await box(page, "Nowy wpis: Literatura").click();
  await page.keyboard.type("Przegląd");
  await page.keyboard.press("Enter");
  await page.keyboard.type("1. Kerbl 2023");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Mip-Splatting");
  const text = section(page, "Literatura").getByRole("textbox", { name: "Treść" });
  await expect(text).toHaveValue("1. Kerbl 2023\n2. Mip-Splatting");
});

test("Start again leaves the menu once a journal holds a note", async ({ page, baseURL }) => {
  await projectsNotebook(page, baseURL!);
  await openProject(page, "Badania");
  await dayBox(page, "Godziny").fill("2");
  await page.getByRole("button", { name: "Więcej", exact: true }).click();
  await expect(page.getByRole("navigation").getByRole("listitem")).toHaveText([
    "Historia",
    "Asystent",
    "Linki do czytania",
    "Clockify",
    "Zmień układ",
  ]);
});

test("switching to English leaves every number of a notebook of projects as it was typed", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 29, 12));
  await projectsNotebook(page, baseURL!);
  await openNewProject(page);
  await box(page, "Nazwa nowego projektu").fill("Sport");
  await page.getByRole("button", { name: "Sport", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sport" })).toBeVisible();
  // Typed in Polish: 5.25 km, 81.5 kg and 1.5 hours. Read the English way: 5250, 81500, 1500.
  await fillSport(page, "Bieg 29.12.2026", "5,250");
  await fillSport(page, "Waga 29.12.2026", "81,500");
  await tabLink(page, "Biurko").click();
  const sent = sentToServer(page, "1,500");
  await box(page, "Badania: Godziny").fill("1,500");
  await sent;

  const shown = async () => {
    await tabLink(page, "Biurko").click();
    const week = await page.locator(".week-total").textContent();
    await openProject(page, "Sport");
    const month = await page.getByRole("heading", { level: 2, name: /^Dziennik/ }).textContent();
    const summary = section(page, "(Podsumowanie|Summary)");
    const lines = await summary.locator(".line > p:first-child").allTextContents();
    // The summary keeps a dot with the piece before it by a no-break space.
    return [week, month, ...lines].map((text) => text?.replace(/\s+/g, " "));
  };
  expect(await shown()).toEqual([
    "1:30 h w tym tygodniu",
    "Dziennik Grudzień · 5,25 km · śr. 81,5 kg",
    "Ten tydzień · 1 dzień treningu · 5,25 km · śr. 81,5 kg",
    "Grudzień · 1 dzień treningu · 5,25 km · śr. 81,5 kg",
  ]);

  await page.getByRole("button", { name: "Więcej", exact: true }).click();
  await page.getByRole("button", { name: "Historia", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Historia" });
  await panel.getByRole("button", { name: "English", exact: true }).click();
  const english = page.getByRole("complementary", { name: "History" });
  await expect(english).toContainText("App language: English.");
  await english.getByRole("button", { name: "Close", exact: true }).click();
  const numbers = [
    "1:30 h this week",
    "Dziennik December · 5,25 km · avg 81,5 kg",
    "This week · 1 training day · 5,25 km · avg 81,5 kg",
    "December · 1 training day · 5,25 km · avg 81,5 kg",
  ];
  expect(await shown()).toEqual(numbers);
  await page.reload();
  expect(await shown()).toEqual(numbers);
});

/** Gives a project a first day, as the admin tool does through the server, and opens it again. */
async function startsOn(page: Page, title: string, starts: string) {
  await page.evaluate(
    async ({ title, starts }) => {
      const post = (url: string, body: unknown) =>
        fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-account": "1" },
          body: JSON.stringify(body),
        }).then((res) => res.json());
      const { layout } = await post("/api/sync", { cursor: 0, layoutVersion: 0, cells: [] });
      const pages = layout.data.pages.map((p: { title: string }) =>
        p.title === title ? { ...p, starts } : p,
      );
      await post("/api/layout", { base: layout.version, layout: { ...layout.data, pages } });
    },
    { title, starts },
  );
  await page.reload();
}

test("a project that starts later shows its first day, not the empty days before it", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 30, 10, 0));
  await projectsNotebook(page, baseURL!);
  await startsOn(page, "Badania", "2027-01-01");
  await openProject(page, "Badania");
  await expect(section(page, "Dziennik")).toContainText("Zaczyna się 1 sty 2027.");
  await expect(dayBox(page, "Godziny", new Date(2026, 11, 30))).toHaveCount(0);
  await tabLink(page, "Biurko").click();
  await expect(box(page, "Badania: Godziny")).toHaveCount(0);

  await page.clock.setFixedTime(new Date(2027, 0, 1, 10, 0));
  await page.reload();
  await expect(box(page, "Badania: Godziny")).toBeVisible();
  await openProject(page, "Badania");
  await expect(dayBox(page, "Godziny", new Date(2027, 0, 1))).toBeVisible();
  await expect(dayBox(page, "Godziny", new Date(2026, 11, 31))).toHaveCount(0);
  await expect(section(page, "Dziennik")).not.toContainText("Zaczyna się");
});
