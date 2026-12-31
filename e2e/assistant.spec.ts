import { expect, test } from "@playwright/test";
import {
  assistantPanel,
  closeAssistant,
  openApp,
  openAssistant,
  openTab,
  ownAccount,
  projectsNotebook,
  sentToServer,
  tabLink,
} from "./helpers.ts";

test("asking the assistant for bigger letters makes the tables bigger", async ({ page }) => {
  await openApp(page);
  const cell = page.getByRole("cell").first();
  const fontSize = () => cell.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await fontSize();

  await openAssistant(page);
  const panel = assistantPanel(page);
  await panel.getByRole("textbox", { name: "Twoja wiadomość" }).fill("Zrób większe litery");
  await panel.getByRole("button", { name: "Wyślij" }).click();
  await expect(panel.getByText("Powiększyłem litery.")).toBeVisible();

  await expect.poll(fontSize).toBeGreaterThan(before);
});

test("the assistant writes what it is asked to, and undoing it brings back what was there", async ({
  page,
  baseURL,
}) => {
  await ownAccount(page, baseURL!);
  await openApp(page);
  const now = new Date();
  const hours = page.getByRole("textbox", {
    name: `Godz. ${now.getDate()}.${now.getMonth() + 1}.${now.getFullYear()}`,
    exact: true,
  });
  const before = await hours.inputValue();
  expect(before).not.toBe("7");

  await openAssistant(page);
  const panel = assistantPanel(page);
  await panel.getByRole("textbox", { name: "Twoja wiadomość" }).fill("Wpisz dziś 7 godzin");
  await panel.getByRole("button", { name: "Wyślij" }).click();
  await expect(panel.getByText("Wpisałem 7 godzin na dziś.")).toBeVisible();
  await expect(hours).toHaveValue("7");

  await panel.getByRole("button", { name: "Cofnij tę zmianę" }).click();
  await expect(panel.getByText("Cofnięto tę zmianę.", { exact: false })).toBeVisible();
  await expect(hours).toHaveValue(before);
});

test("the assistant adds a table that takes notes at once, and undoing the change hides it", async ({
  page,
  baseURL,
}) => {
  await ownAccount(page, baseURL!);
  await openApp(page);
  await openAssistant(page);
  const panel = assistantPanel(page);
  await panel
    .getByRole("textbox", { name: "Twoja wiadomość" })
    .fill("Dodaj tabelę na ciśnienie, rano i wieczorem");
  await panel.getByRole("button", { name: "Wyślij" }).click();
  await expect(panel.getByText("Dodałem tabelę Ciśnienie.")).toBeVisible();

  // On a phone the panel covers the whole screen, so it is closed first.
  await closeAssistant(page);
  await openTab(page, "Ciśnienie");
  const now = new Date();
  const morning = page.getByRole("textbox", {
    name: `Rano ${now.getDate()}.${now.getMonth() + 1}.${now.getFullYear()}`,
    exact: true,
  });
  const sent = sentToServer(page, "130");
  await morning.fill("130");
  await sent;

  await openAssistant(page);
  await panel.getByRole("button", { name: "Cofnij tę zmianę" }).click();
  await expect(panel.getByText(/^Cofnięto tę zmianę\./)).toBeVisible();
  await expect(tabLink(page, "Ciśnienie")).toHaveCount(0);
});

test("in a notebook of projects the assistant writes today's line and a to-do, and undoing takes both back", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  const note = page.getByRole("textbox", { name: "Badania: Notatka", exact: true });
  const toDo = page.locator(".tasks ul:not(.now):not(.done) textarea");
  const sent = sentToServer(page, "Seminarium");
  await note.fill("Seminarium");
  await sent;

  await page.getByRole("button", { name: "Więcej", exact: true }).click();
  await openAssistant(page);
  const panel = assistantPanel(page);
  await expect(panel.getByText("co zmienić w projektach", { exact: false })).toBeVisible();
  await panel.getByRole("textbox", { name: "Twoja wiadomość" }).fill("Wpisz dziś pomiary");
  await panel.getByRole("button", { name: "Wyślij" }).click();
  await expect(panel.getByText("Wpisałem notatkę na dziś i dopisałem zadanie.")).toBeVisible();
  await expect(note).toHaveValue("Pomiary");
  await expect(toDo).toHaveValue("Oddać raport");

  // The talk stays on this device: after the app is opened again it is there, and the change
  // can still be taken back.
  await page.reload();
  await page.getByRole("button", { name: "Więcej", exact: true }).click();
  await openAssistant(page);
  await expect(panel.getByText("Ty: Wpisz dziś pomiary")).toBeVisible();
  await expect(panel.getByText("Wpisałem notatkę na dziś i dopisałem zadanie.")).toBeVisible();

  await panel.getByRole("button", { name: "Cofnij tę zmianę" }).click();
  await expect(panel.getByText("Cofnięto tę zmianę.", { exact: false })).toBeVisible();
  await expect(note).toHaveValue("Seminarium");
  await expect(toDo).toHaveCount(0);
});
