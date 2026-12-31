import { expect, test } from "@playwright/test";
import {
  onPhone,
  openApp,
  openTab,
  ownAccount,
  sentToServer,
  settled,
  tabLink,
} from "./helpers.ts";

const today = new Date();
const month = today.getMonth() + 1;
const year = today.getFullYear();

// The laptop and the phone run at the same time against one demo server,
// so each types into its own cells.
const laptop = { day: 10, monthName: "Marzec", roman: "III", recipe: 1, money: "Przychody (P)" };
const phone = { day: 20, monthName: "Wrzesień", roman: "IX", recipe: 2, money: "Koszty (K)" };

interface Case {
  tab: string;
  kind: string;
  cell: (place: typeof laptop) => string;
  typed: string;
  /** What the cell shows once it is left, if the app tidies the value. */
  shows?: string;
}

const cases: Case[] = [
  { tab: "Praca", kind: "days", cell: (p) => `Godz. ${p.day}.${month}.${year}`, typed: "6" },
  { tab: "Waga", kind: "months", cell: (p) => `Anna ${p.monthName} ${year}`, typed: "60,5" },
  { tab: "Sport", kind: "items", cell: (p) => `Basen ${p.day}.${month}`, typed: "x", shows: "×" },
  { tab: "Budżet", kind: "ledger", cell: (p) => `Zakupy ${p.roman} Wyd.`, typed: "350" },
  { tab: "Przepisy", kind: "list", cell: (p) => `Przepis ${p.recipe}`, typed: "Mąka, jajka." },
  { tab: "Rachunki", kind: "monthly list", cell: (p) => p.money, typed: "6300" },
];

for (const { tab, kind, cell, typed, shows = typed } of cases) {
  test(`${tab} (${kind}): a typed value stays after a reload`, async ({ page }) => {
    await openApp(page);
    await openTab(page, tab);
    const field = page.getByRole("textbox", {
      name: cell(onPhone(page) ? phone : laptop),
      exact: true,
    });
    await expect(field).not.toHaveValue(shows);

    const sent = sentToServer(page, shows);
    await field.fill(typed);
    await field.press("Tab");
    await expect(field).toHaveValue(shows);
    expect((await sent).ok()).toBe(true);

    await page.reload();
    await expect(field).toHaveValue(shows);
  });
}

test("says why a note waits when the server takes no more from this account today", async ({
  page,
}) => {
  await page.route("**/api/sync", async (route) => {
    const { cells } = route.request().postDataJSON() as { cells: unknown[] };
    if (!cells.length) return route.fallback();
    await route.fulfill({ status: 429, json: { error: "allowance" } });
  });
  await openApp(page);
  await openTab(page, "Praca");
  const day = (onPhone(page) ? phone : laptop).day + 1;
  const field = page.getByRole("textbox", { name: `Godz. ${day}.${month}.${year}`, exact: true });
  await field.fill("7");
  await field.press("Tab");

  const status = page.getByRole("status").filter({ hasText: "Serwer przyjął już dziś" });
  await expect(status).toContainText("resztę wyślę jutro");
  await page.reload();
  await expect(field).toHaveValue("7");
});

test("a new version of the app: the line says so, and one click opens it", async ({ page }) => {
  await openApp(page);
  await openTab(page, "Praca");
  const refresh = page.getByRole("button", { name: "Odśwież" });
  await expect(refresh).toHaveCount(0);

  // What the server answers an app too old for it (see server/app.ts).
  await page.route("**/api/sync", (route) =>
    route.fulfill({ status: 426, json: { error: "update" } }),
  );
  await page.reload();
  const line = page.getByRole("status").filter({ hasText: "nowa wersja" });
  await expect(line).toContainText(
    "Jest nowa wersja aplikacji. Notatki są zapisane na tym komputerze.",
  );
  await page.evaluate(() => Object.assign(window, { before: true }));
  await page.unroute("**/api/sync");
  await line.getByRole("button", { name: "Odśwież" }).click();

  await expect.poll(() => page.evaluate(() => "before" in window)).toBe(false);
  await expect(tabLink(page, "Praca")).toHaveAttribute("aria-current", "page");
  await expect(line).toHaveCount(0);
  await expect(refresh).toHaveCount(0);
});

test("names another account whose notes on this device the server does not have yet", async ({
  page,
}) => {
  await openApp(page);
  // What a sign-in of another account leaves on the device when its notes were not sent.
  await page.evaluate(async () => {
    const open = indexedDB.open("brain-dump-2", 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("cells", { keyPath: "k" }).createIndex("y", "y");
      open.result.createObjectStore("edits", { keyPath: "n" }).createIndex("sent", "sent");
      open.result.createObjectStore("meta");
    };
    const db = await new Promise<IDBDatabase>(
      (resolve) => (open.onsuccess = () => resolve(open.result)),
    );
    const tx = db.transaction(["edits", "meta"], "readwrite");
    tx.objectStore("meta").put(
      { id: 2, email: "guest@example.com", name: "Guest", ai: false },
      "user",
    );
    tx.objectStore("edits").put({
      n: "1",
      k: "x",
      page: "log",
      row: "",
      col: "note",
      value: "Basen",
      at: 1,
      sent: 0,
    });
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
  });
  await page.reload();

  await expect(page.getByRole("status").filter({ hasText: "guest@example.com" })).toContainText(
    "Niewysłane zmiany konta guest@example.com na tym urządzeniu: 1. Pójdą, gdy to konto znowu się tu zaloguje.",
  );
});

test("amounts after a comma add up, and digits the app cannot read show in red", async ({
  page,
}) => {
  await openApp(page);
  await openTab(page, "Budżet");
  const roman = onPhone(page) ? "XI" : "V";
  const field = page.getByRole("textbox", { name: `Zakupy ${roman} Wyd.`, exact: true });
  // Amounts are added with a plus here, so a phone shows its whole keyboard.
  await expect(field).not.toHaveAttribute("inputmode");
  const column = await field.evaluate((el) => el.closest("td")!.cellIndex);
  const total = page.locator("tfoot tr.summary > *").nth(column);

  await field.fill("700 1500");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveCSS("color", "rgb(176, 0, 0)");
  await expect(total).toHaveText("");

  await field.fill("700, 1 500");
  await expect(field).not.toHaveAttribute("aria-invalid");
  await expect(total).toHaveText("2 200");
});

test("a time box keeps a phone's keyboard of digits, as a time needs nothing else", async ({
  page,
  baseURL,
}) => {
  await ownAccount(page, baseURL!);
  await page.clock.setFixedTime(new Date(2026, 11, 30, 12));
  await openApp(page);
  await openTab(page, "Praca");
  const start = page.getByRole("textbox", { name: "Start 7.12.2026", exact: true });
  await expect(start).toHaveAttribute("inputmode", "decimal");
  await start.fill("7,30");
  await start.blur();
  await expect(start).toHaveValue("7:30");
});

test("a mark typed as a capital X, as a phone writes it, becomes the same × as a small one", async ({
  page,
  baseURL,
}) => {
  await ownAccount(page, baseURL!);
  await page.clock.setFixedTime(new Date(2026, 11, 30, 12));
  await openApp(page, { id: "sport", title: "Sport" });
  for (const [day, typed] of [
    ["29.12", "X"],
    ["30.12", "x"],
  ]) {
    const box = page.getByRole("textbox", { name: `Basen ${day}`, exact: true });
    await box.fill(typed);
    await box.blur();
    await expect(box).toHaveValue("×");
  }
});

test("passing through a cell without typing changes nothing", async ({ page }) => {
  await openApp(page);
  const field = page.getByRole("textbox", { name: `Start 4.${month}.${year}`, exact: true });
  await expect(field).toHaveValue("830");

  await field.focus();
  await field.press("Tab");
  await settled(page);
  expect(await field.inputValue()).toBe("830");

  await page.reload();
  await expect(field).toHaveValue("830");
});

test("goes on typing in the same day when the months shown change", async ({ page, baseURL }) => {
  test.skip(onPhone(page), "The months move the same way in any window; one size is enough.");
  await ownAccount(page, baseURL!);
  await page.setViewportSize({ width: 700, height: 768 });
  await page.clock.install({ time: new Date(2026, 11, 31, 23, 59, 50) });
  await openApp(page);
  await openTab(page, "Praca");
  const day = (date: string) => page.getByRole("textbox", { name: `Godz. ${date}`, exact: true });
  const months = page.locator("table.days thead th.month");
  const narrow = await months.count();

  // A wider window shows the months before this one too.
  await day("6.12.2026").fill("8");
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(months).not.toHaveCount(narrow);
  await page.keyboard.type("5");
  await expect(day("6.12.2026")).toHaveValue("85");
  await expect(day("6.10.2026")).toHaveValue("");

  // Midnight at the end of the year: the months move on by one.
  await day("31.12.2026").fill("7");
  await page.clock.runFor(15_000);
  await expect(months.last()).toHaveText("Styczeń 2027");
  await page.keyboard.type("5");
  await expect(day("31.12.2026")).toHaveValue("75");
  await expect(day("31.1.2027")).toHaveValue("");

  // A narrower window no longer shows the month typed in: the next key goes to no other day.
  await day("7.11.2026").fill("3");
  await page.setViewportSize({ width: 700, height: 768 });
  await expect(months).toHaveCount(narrow);
  await page.keyboard.type("4");
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(day("7.11.2026")).toHaveValue("3");
  await expect(day("7.12.2026")).toHaveValue("");
  await expect(day("7.1.2027")).toHaveValue("");
});

test("Tab goes on to the next day of the same month, and after its last day to the next month", async ({
  page,
  baseURL,
}) => {
  test.skip(onPhone(page), "A phone shows one month at a time.");
  await ownAccount(page, baseURL!);
  await page.clock.setFixedTime(new Date(2026, 11, 30, 12));
  await openApp(page);
  await openTab(page, "Praca");
  const box = (name: string) => page.getByRole("textbox", { name, exact: true });
  await expect(page.locator("table.days thead th.month")).toContainText([
    "Listopad 2026",
    "Grudzień 2026",
  ]);

  await box("Godz. 6.11.2026").fill("8");
  await page.keyboard.press("Tab");
  await expect(box("Start 7.11.2026")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(box("Godz. 6.11.2026")).toBeFocused();

  await box("Godz. 30.11.2026").fill("6");
  await page.keyboard.press("Tab");
  await expect(box("Start 1.12.2026")).toBeFocused();
  await page.keyboard.type("8:00");
  await page.keyboard.press("Tab");
  await expect(box("Godz. 1.12.2026")).toBeFocused();
  await expect(box("Start 1.12.2026")).toHaveValue("8:00");
  await expect(box("Godz. 30.11.2026")).toHaveValue("6");
});

test("the sync of every minute waits until typing pauses", async ({ page, baseURL }) => {
  await ownAccount(page, baseURL!);
  await page.clock.install({ time: new Date(2027, 0, 5, 9) });
  await openApp(page);
  await openTab(page, "Przepisy");
  const field = page.getByRole("textbox", { name: "Przepis 1", exact: true });
  const before = await field.inputValue();
  const sent: string[] = [];
  page.on("request", (request) => {
    if (!request.url().endsWith("/api/sync")) return;
    const { cells } = request.postDataJSON() as { cells: { value: string }[] };
    sent.push(...cells.map((cell) => cell.value).filter((value) => value.startsWith(before)));
  });
  await field.click();
  // To the end of the text: on a Mac the End key only scrolls.
  await field.evaluate((box: HTMLTextAreaElement) =>
    box.setSelectionRange(box.value.length, box.value.length),
  );
  // A key every second for 70 seconds: the minute passes while typing.
  for (let i = 0; i < 70; i++) {
    await field.press("x");
    await page.clock.runFor(1000);
  }
  const typed = before + "x".repeat(70);
  const done = sentToServer(page, typed);
  await page.clock.runFor(2000);
  await done;
  expect(sent).toEqual([typed]);
});
