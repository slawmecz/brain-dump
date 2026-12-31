import { expect, test, type Page } from "@playwright/test";
import { openApp, ownAccount } from "./helpers.ts";

async function openAt(page: Page, baseURL: string, time: Date, tab: { id: string; title: string }) {
  await page.clock.install({ time });
  await ownAccount(page, baseURL);
  await openApp(page, tab);
}

/** A tab opened at 22:30 on New Year's Eve; the lid is then closed until the morning. */
const evening = new Date(2026, 11, 31, 22, 30);
const morning = (page: Page) => page.clock.fastForward("10:00:00");

test("a yearly table left open overnight shows the new year in the morning, and writes there", async ({
  page,
  baseURL,
}) => {
  await openAt(page, baseURL!, evening, { id: "sport", title: "Sport" });
  const corner = page.locator("th.corner");
  await expect(corner).toHaveText("Sport 2026");
  // The cursor stays where it was last evening.
  await page.getByRole("textbox", { name: "Basen 31.12", exact: true }).fill("x");
  await morning(page);
  await expect(corner).toHaveText("Sport 2027");
  await expect(page.getByRole("button", { name: "Dziś", exact: true })).toHaveCount(0);

  const written = page.waitForResponse((response) => {
    if (!response.url().endsWith("/api/sync")) return false;
    const { cells } = response.request().postDataJSON() as {
      cells: { col: string; value: string }[];
    };
    return cells.some((cell) => cell.col === "2027-01-01" && cell.value === "×");
  });
  const box = page.getByRole("textbox", { name: "Basen 1.1", exact: true });
  await box.fill("x");
  await box.blur();
  await written;
});

test("a table of months left open overnight shows the new year in the morning", async ({
  page,
  baseURL,
}) => {
  await openAt(page, baseURL!, evening, { id: "weight", title: "Waga" });
  await expect(page.getByRole("button", { name: "2027 ▶" })).toBeVisible();
  await morning(page);
  await expect(page.getByRole("button", { name: "2028 ▶" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dziś", exact: true })).toHaveCount(0);
});

test("days moved with Wcześniej and Dalej follow the new month in the morning", async ({
  page,
  baseURL,
}) => {
  await openAt(page, baseURL!, evening, { id: "log", title: "Praca" });
  await page.getByRole("button", { name: "◀ Wcześniej" }).click();
  await page.getByRole("button", { name: "Dalej ▶" }).click();
  await morning(page);
  await expect(page.getByText("Styczeń 2027")).toBeVisible();
});

test("typing at midnight keeps its box; the new year comes a minute after the last key", async ({
  page,
  baseURL,
}) => {
  await openAt(page, baseURL!, new Date(2026, 11, 31, 23, 59, 50), { id: "sport", title: "Sport" });
  const corner = page.locator("th.corner");
  const box = page.getByRole("textbox", { name: "Basen 31.12", exact: true });
  await box.fill("x");
  await page.clock.runFor(15_000);
  await expect(corner).toHaveText("Sport 2026");
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("x");

  await page.clock.runFor(60_000);
  await expect(corner).toHaveText("Sport 2027");
});
