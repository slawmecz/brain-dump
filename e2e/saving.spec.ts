import { expect, test } from "@playwright/test";
import { openApp, openTab, ownAccount, sentToServer, settled } from "./helpers.ts";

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
  test(`${tab} (${kind}): a typed value stays after a reload`, async ({ page, isMobile }) => {
    await openApp(page);
    await openTab(page, tab);
    const field = page.getByRole("textbox", { name: cell(isMobile ? phone : laptop), exact: true });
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
  isMobile,
}) => {
  await page.route("**/api/sync", async (route) => {
    const { cells } = route.request().postDataJSON() as { cells: unknown[] };
    if (!cells.length) return route.fallback();
    await route.fulfill({ status: 429, json: { error: "allowance" } });
  });
  await openApp(page);
  await openTab(page, "Praca");
  const day = (isMobile ? phone : laptop).day + 1;
  const field = page.getByRole("textbox", { name: `Godz. ${day}.${month}.${year}`, exact: true });
  await field.fill("7");
  await field.press("Tab");

  const status = page.getByRole("status").filter({ hasText: "Serwer przyjął już dziś" });
  await expect(status).toContainText("resztę wyślę jutro");
  await page.reload();
  await expect(field).toHaveValue("7");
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
  isMobile,
}) => {
  await openApp(page);
  await openTab(page, "Budżet");
  const roman = isMobile ? "XI" : "V";
  const field = page.getByRole("textbox", { name: `Zakupy ${roman} Wyd.`, exact: true });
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
  await field.press("End");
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
