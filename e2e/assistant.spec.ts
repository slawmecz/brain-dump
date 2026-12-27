import { expect, test } from "@playwright/test";
import { assistantPanel, openApp, openAssistant } from "./helpers.ts";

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
