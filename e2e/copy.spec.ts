import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { dayKey } from "../src/core/dates";
import { parseCsv, unpack } from "../src/export/test-helpers";
import { openApp, ownAccount, saveScreen, sentToServer } from "./helpers.ts";

const today = new Date();
const month = today.getMonth() + 1;
const year = today.getFullYear();
const day = dayKey(year, month, 12);

const hours = (page: Page) =>
  page.getByRole("textbox", { name: `Godz. 12.${month}.${year}`, exact: true });

interface Saved {
  page: string;
  row: string;
  col: string;
  value: string;
}

test.beforeEach(async ({ page, baseURL }) => {
  await ownAccount(page, baseURL!);
  await openApp(page);
});

/** Clicks the button and unpacks the file the app gives the browser to save. */
async function saveCopy(page: Page, button: Locator) {
  const downloading = page.waitForEvent("download");
  await button.click();
  const download = await downloading;
  const files = unpack(readFileSync(await download.path())).files;
  const text = (name: string) => String(files.get(name)).replace(/^\uFEFF/, "");
  return { name: download.suggestedFilename(), files, text, notes: JSON.parse(text("notes.json")) };
}

test("saves every note with its whole history to one file", async ({ page }) => {
  for (const value of ["3", "4"]) {
    const sent = sentToServer(page, value);
    await hours(page).fill(value);
    await hours(page).press("Tab");
    await sent;
  }
  await page.getByRole("button", { name: "Historia", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Historia" });

  const copy = await saveCopy(page, panel.getByRole("button", { name: "Zapisz kopię na dysk" }));

  expect(copy.name).toMatch(/^notatki-demo-\d{4}-\d{2}-\d{2}\.zip$/);
  await expect(panel.getByRole("status")).toHaveText(
    `Zapisano kopię w pliku ${copy.name}, zwykle w folderze Pobrane.`,
  );
  expect(copy.notes.historyComplete).toBe(true);
  const versions = (copy.notes.history as Saved[])
    .filter((h) => h.page === "log" && h.row === day && h.col === "hours")
    .map((h) => h.value);
  expect(versions.slice(-2)).toEqual(["3", "4"]);
  expect(copy.text("CZYTAJ.txt")).toContain("Historia jest pełna");
  expect(copy.files.has("notatki.xlsx")).toBe(true);
  const [header, ...rows] = parseCsv(copy.text("tabele/log.csv"));
  const row = rows.find((r) => r[0] === day);
  expect(row?.[header.indexOf("Godz.")]).toBe("4");
  await saveScreen(page, "copy-saved");
});

test("saves what this computer has while there is no internet", async ({ page, context }) => {
  await context.setOffline(true);
  await hours(page).fill("5");
  await hours(page).press("Tab");
  const status = page.getByRole("status").filter({ hasText: "Brak internetu" });
  await expect(status).toContainText("Niewysłane zmiany: 1, najstarsza z ");

  const copy = await saveCopy(page, status.getByRole("button", { name: "Zapisz kopię na dysk" }));

  await expect(status).toContainText(
    `Zapisano kopię w pliku ${copy.name}, zwykle w folderze Pobrane. ` +
      "Nie było połączenia z serwerem, więc jest w niej tylko to, co jest na tym komputerze.",
  );
  expect(copy.notes.historyComplete).toBe(false);
  expect(copy.notes.log).toEqual([
    { page: "log", row: day, col: "hours", value: "5", at: expect.any(Number), sent: false },
  ]);
  // The notes that came from the server earlier are in it too.
  const cells = copy.notes.cells as Saved[];
  expect(cells.length).toBeGreaterThan(1);
  expect(cells).toContainEqual(
    expect.objectContaining({ page: "log", row: day, col: "hours", value: "5" }),
  );
  expect(copy.text("CZYTAJ.txt")).toContain("Historia nie jest pełna");
  await saveScreen(page, "copy-offline");

  // Back online, the note goes to the server as always, and the line goes away.
  const sent = sentToServer(page, "5");
  await context.setOffline(false);
  await sent;
  await expect(status).toBeHidden();
});
