import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { saveScreen, sentToServer, tabLink } from "./helpers.ts";

const today = new Date();
const month = today.getMonth() + 1;
const year = today.getFullYear();

/** An account of this test alone, with nothing in it yet, as on the day it was made. */
function newAccount() {
  return { name: "demo", value: `new-${randomUUID()}` };
}

const firstScreen = (page: Page, title = "Od czego chcesz zacząć?") =>
  page.getByRole("heading", { name: title });

const choice = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name}`) });

const historyPanel = (page: Page, name = "Historia") => page.getByRole("complementary", { name });

test("asks a new notebook once what it starts with", async ({ page, baseURL }) => {
  await page.context().addCookies([{ ...newAccount(), url: baseURL }]);
  await page.goto("/");
  await expect(firstScreen(page)).toBeVisible();
  // A browser's translator would change the notes and the short names of the days.
  await expect(page.locator("html")).toHaveAttribute("translate", "no");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveCount(0);
  await saveScreen(page, "first-screen");

  const saved = page.waitForResponse((r) => r.url().endsWith("/api/layout"));
  await choice(page, "Kalendarz papierowy").click();
  expect((await saved).status()).toBe(200);
  await expect(tabLink(page, "Praca")).toHaveAttribute("aria-current", "page");
  await tabLink(page, "Wydarzenia").click();
  await expect(page.getByRole("textbox", { name: "Kino", exact: true })).toHaveValue("Kino");

  const synced = page.waitForResponse((r) => r.url().endsWith("/api/sync"));
  await page.reload();
  await synced;
  await expect(tabLink(page, "Wydarzenia")).toHaveAttribute("aria-current", "page");
  await expect(firstScreen(page)).toHaveCount(0);
});

test("a second device takes what the first one chose", async ({ page, browser, baseURL }) => {
  const account = { ...newAccount(), url: baseURL };
  await page.context().addCookies([account]);
  const other = await browser.newContext({ baseURL, locale: "pl-PL" });
  await other.addCookies([account]);
  const second = await other.newPage();
  await page.goto("/");
  await second.goto("/");
  await expect(firstScreen(page)).toBeVisible();
  await expect(firstScreen(second)).toBeVisible();

  await choice(page, "Kalendarz papierowy").click();
  await expect(tabLink(page, "Praca")).toHaveAttribute("aria-current", "page");
  // Still open on the second device: its choice comes too late, so it gets the first one.
  const refused = second.waitForResponse((r) => r.url().endsWith("/api/layout"));
  await choice(second, "Badania").click();
  expect((await refused).status()).toBe(409);
  await expect(tabLink(second, "Praca")).toHaveAttribute("aria-current", "page");
  await expect(firstScreen(second)).toHaveCount(0);
  await other.close();
});

test("starts again from History while the notebook is empty", async ({ page, baseURL }) => {
  await page.context().addCookies([{ ...newAccount(), url: baseURL }]);
  await page.goto("/");
  await choice(page, "Kalendarz papierowy").click();
  await expect(tabLink(page, "Praca")).toHaveAttribute("aria-current", "page");

  await page.getByRole("button", { name: "Historia", exact: true }).click();
  await historyPanel(page).getByRole("button", { name: "Zacznij od nowa" }).click();
  await expect(page.getByText("Notatnik jest jeszcze pusty, więc możesz wybrać")).toBeVisible();
  await saveScreen(page, "first-screen-again");
  await page.getByRole("button", { name: "Wróć", exact: true }).click();
  await expect(tabLink(page, "Praca")).toHaveAttribute("aria-current", "page");

  await page.getByRole("button", { name: "Historia", exact: true }).click();
  await historyPanel(page).getByRole("button", { name: "Zacznij od nowa" }).click();
  await page.getByRole("button", { name: "English", exact: true }).click();
  await expect(firstScreen(page, "What do you want to start with?")).toBeVisible();
  await choice(page, "Paper calendar").click();
  await expect(tabLink(page, "Work")).toHaveAttribute("aria-current", "page");

  // Once a note is written, the notebook keeps what it has.
  const cell = page.getByRole("textbox", { name: `Hours 12.${month}.${year}`, exact: true });
  const sent = sentToServer(page, "3");
  await cell.fill("3");
  await cell.press("Tab");
  await sent;
  await page.getByRole("button", { name: "History", exact: true }).click();
  const panel = historyPanel(page, "History");
  await expect(panel.getByRole("listitem").filter({ hasText: "Work · " }).first()).toBeVisible();
  await expect(panel.getByRole("button", { name: "Start again" })).toHaveCount(0);
});
