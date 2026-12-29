import { expect, test } from "@playwright/test";
import { assistantPanel, openApp, openAssistant, ownAccount } from "./helpers.ts";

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
