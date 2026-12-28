import { expect, test, type Page } from "@playwright/test";
import { dayKey } from "../src/core/dates";
import { dayText } from "../src/core/place";
import {
  assistantPanel,
  closeAssistant,
  openApp,
  openAssistant,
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
