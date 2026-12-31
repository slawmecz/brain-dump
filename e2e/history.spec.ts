import { expect, test, type Page } from "@playwright/test";
import { dayKey } from "../src/core/dates";
import { dayText } from "../src/core/place";
import {
  assistantPanel,
  closeAssistant,
  openApp,
  openAssistant,
  openTab,
  ownAccount,
  saveScreen,
  sentToServer,
} from "./helpers.ts";

const today = new Date();
const month = today.getMonth() + 1;
const year = today.getFullYear();

const historyPanel = (page: Page) => page.getByRole("complementary", { name: "Historia" });

test.beforeEach(async ({ page, baseURL }) => {
  await ownAccount(page, baseURL!);
  await openApp(page);
});

test("brings back what a note said before it was changed", async ({ page }) => {
  const cell = page.getByRole("textbox", { name: `Godz. 12.${month}.${year}`, exact: true });
  for (const value of ["3", "4"]) {
    const sent = sentToServer(page, value);
    await cell.fill(value);
    await cell.press("Tab");
    await sent;
  }

  await page.getByRole("button", { name: "Historia", exact: true }).click();
  const panel = historyPanel(page);
  const place = `Praca · ${dayText(dayKey(year, month, 12), "pl")} · Godz.`;
  const latest = panel.getByRole("listitem").filter({ hasText: place }).first();
  await expect(latest).toContainText("Przed zmianą: 3");
  await expect(latest).toContainText("Po zmianie: 4");
  // A change is one line until it is opened.
  await expect(latest.getByText("Przed zmianą: 3")).toBeHidden();
  await latest.locator("summary").click();
  await expect(latest.getByText("Przed zmianą: 3")).toBeVisible();
  await saveScreen(page, "history-notes");

  await latest.getByRole("button", { name: "Przywróć to, co było" }).click();
  await expect(panel.getByRole("status")).toHaveText(
    "Przywrócono. Ta zmiana też jest zapisana w historii.",
  );
  await expect(cell).toHaveValue("3");
  // Bringing it back is a change of its own, at the top, and can be taken back the same way.
  await expect(latest).toContainText("Przed zmianą: 4");
  await expect(latest).toContainText("Po zmianie: 3");

  await page.reload();
  await expect(cell).toHaveValue("3");
});

test("takes back the assistant's change, from the chat and from the history", async ({ page }) => {
  const cell = page.getByRole("cell").first();
  const fontSize = () => cell.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await fontSize();

  await openAssistant(page);
  const assistant = assistantPanel(page);
  await assistant.getByRole("textbox", { name: "Twoja wiadomość" }).fill("Zrób większe litery");
  await assistant.getByRole("button", { name: "Wyślij" }).click();
  await expect(assistant.getByText("Powiększyłem litery.")).toBeVisible();
  await expect.poll(fontSize).toBeGreaterThan(before);

  await assistant.getByRole("button", { name: "Cofnij tę zmianę" }).click();
  await expect(assistant.getByText(/^Cofnięto tę zmianę\./)).toBeVisible();
  await saveScreen(page, "assistant-undone");
  await expect.poll(fontSize).toBe(before);

  // On a phone the panel covers the whole screen, so it is closed first.
  await closeAssistant(page);
  await page.getByRole("button", { name: "Historia", exact: true }).click();
  const panel = historyPanel(page);
  await panel.getByRole("button", { name: "Układ tabel" }).click();
  const layouts = panel.getByRole("listitem").filter({ hasText: "Zmieniono wielkość liter" });
  await expect(layouts).toHaveText([/z 24 na 20/, /z 20 na 24/]);
  // The layout before the undo can come back too, after a look at what that would change.
  await layouts.first().getByRole("button", { name: "Przywróć układ sprzed tej zmiany" }).click();
  const confirm = layouts.first().locator(".confirm");
  await expect(confirm).toContainText("Po przywróceniu:");
  await expect(confirm).toContainText("Zmieniono wielkość liter z 20 na 24");
  await saveScreen(page, "history-layout");
  await layouts.first().getByRole("button", { name: "Tak, przywróć" }).click();
  await expect(panel.getByRole("status")).toHaveText(
    "Przywrócono układ. Ta zmiana też jest zapisana w historii.",
  );
  await expect.poll(fontSize).toBeGreaterThan(before);
  await expect(layouts).toHaveText([/z 20 na 24/, /z 24 na 20/, /z 20 na 24/]);
});

test("switching to English leaves every number as it was typed, and History takes it back", async ({
  page,
}) => {
  // Typed in Polish: 1.5 hours and 2500 zł. Read the English way they would be 1500 and 2.5.
  for (const [tab, name, value] of [
    ["Praca", `Godz. 12.${month}.${year}`, "1,500"],
    ["Rachunki", "Kwota dopisz", "2.500"],
  ]) {
    await openTab(page, tab);
    const sent = sentToServer(page, value);
    await page.getByRole("textbox", { name, exact: true }).fill(value);
    await page.keyboard.press("Tab");
    await sent;
  }
  const tabs = ["Praca", "Waga", "Sport", "Wydarzenia", "Budżet", "Przepisy", "Rachunki"];
  /** Every number the tabs work out: sums, averages, running totals, the year, the chart. */
  const worked = async () => {
    const all: string[][] = [];
    for (const tab of tabs) {
      await openTab(page, tab);
      const cells = page.locator("td.calc, td.year, tr.summary td, tr.stat td, .bar-value");
      all.push(await cells.allTextContents());
    }
    return all;
  };
  const before = await worked();
  // This month's hours: 4,5 + 5 + 1,5. The bills: 180 + 2500.
  expect(before[0]).toContainEqual(expect.stringMatching(/^11 \(/));
  expect(before[6]).toContainEqual(expect.stringMatching(/^2\s680$/));

  // The button waits while History loads its list, as a click then would be lost.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/changes", async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Historia", exact: true }).click();
  const english = historyPanel(page).getByRole("button", { name: "English", exact: true });
  await expect(english).toBeDisabled();
  release();
  await expect(historyPanel(page)).toContainText("Język aplikacji: polski.");
  // Under it, the version this device runs: when it was built.
  await expect(historyPanel(page)).toContainText(/Wersja aplikacji z \d+ \S+ \d{4}, \d+:\d\d\./);
  await english.click();
  const panel = page.getByRole("complementary", { name: "History" });
  await expect(panel).toContainText("App language: English.");
  await expect(panel).toContainText(/App version of \S.* \d{4}, \d+:\d\d\./);
  await expect(panel.getByRole("button", { name: "Polski", exact: true })).toBeVisible();
  await saveScreen(page, "history-language");
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  expect(await worked()).toEqual(before);
  await page.reload();
  await expect(page.getByRole("button", { name: "History", exact: true })).toBeVisible();
  expect(await worked()).toEqual(before);

  // The switch is a change of the layout like any other, and History can take it back.
  await page.getByRole("button", { name: "History", exact: true }).click();
  await panel.getByRole("button", { name: "Layout of the tables" }).click();
  const change = panel.getByRole("listitem").filter({ hasText: "Changed the language" });
  await change
    .getByRole("button", { name: "Bring back the layout from before this change" })
    .click();
  await change.getByRole("button", { name: "Yes, bring it back" }).click();
  await expect(historyPanel(page)).toContainText("Język aplikacji: polski.");
  await historyPanel(page).getByRole("button", { name: "Zamknij", exact: true }).click();
  expect(await worked()).toEqual(before);
});

test("signs out once the server is reached, after sending what waits, and keeps the notes here", async ({
  page,
  context,
}) => {
  const cell = page.getByRole("textbox", { name: `Godz. 12.${month}.${year}`, exact: true });
  await context.setOffline(true);
  await cell.fill("7");
  await page.getByRole("button", { name: "Historia", exact: true }).click();
  const signOut = historyPanel(page).getByRole("button", { name: "Wyloguj się", exact: true });
  await signOut.click();
  await expect(historyPanel(page)).toContainText("Nie ma połączenia z serwerem.");
  await expect(cell).toHaveValue("7");

  const sent = sentToServer(page, "7");
  await context.setOffline(false);
  await signOut.click();
  await sent;
  await expect(page.getByRole("heading", { name: "Brain Dump" })).toBeVisible();
  await expect(page.locator("main.signin")).toContainText(
    "Zaloguj się kontem Google, aby otworzyć swoje notatki.",
  );
  await expect(page.locator("main.signin .google")).toHaveCSS("color-scheme", "light");
  expect(await page.evaluate(() => localStorage.getItem("account"))).toBeNull();
  const kept = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(kept).toContain("brain-dump-1");
});
