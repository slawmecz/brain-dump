import { expect, test, type Page } from "@playwright/test";
import { projectsNotebook, settled, tabLink } from "./helpers.ts";
import { CLOCKIFY_KEY } from "./mock-api.ts";

const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });

/** A day as the journal names its boxes: "29.12.2026", `ago` days before today. */
function date(ago: number) {
  const day = new Date();
  day.setDate(day.getDate() - ago);
  return `${day.getDate()}.${day.getMonth() + 1}.${day.getFullYear()}`;
}

async function menu(page: Page, item: string) {
  await page.getByRole("button", { name: "Więcej", exact: true }).click();
  await page.getByRole("button", { name: item, exact: true }).click();
}

async function openClockify(page: Page) {
  await menu(page, "Clockify");
  const panel = page.getByRole("complementary", { name: "Clockify" });
  await expect(panel).toBeVisible();
  return panel;
}

const hoursFrom = (page: Page) => page.getByRole("combobox", { name: "Godziny z Clockify" });

test("a project takes its hours from Clockify: shown in its journal and on the desk, not typed", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await tabLink(page, "Badania").click();
  await menu(page, "Zmień układ");
  await expect(page.getByRole("heading", { name: "Sekcje" })).toBeVisible();
  await expect(hoursFrom(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Gotowe", exact: true }).click();

  const panel = await openClockify(page);
  const key = panel.getByLabel("Klucz API z Clockify");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("not-the-right-key");
  await panel.getByRole("button", { name: "Połącz", exact: true }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Clockify nie przyjął tego klucza. Sprawdź, czy został skopiowany w całości.",
  );
  await key.fill(CLOCKIFY_KEY);
  await panel.getByRole("button", { name: "Połącz", exact: true }).click();
  await expect(panel.getByRole("status")).toHaveText("Połączono z Clockify: Demo.");
  await expect(panel.getByLabel("Klucz API z Clockify")).toHaveCount(0);
  await panel.getByRole("button", { name: "Zamknij", exact: true }).click();

  await menu(page, "Zmień układ");
  await expect(hoursFrom(page).locator("option")).toHaveText([
    "nie, wpisywane ręcznie",
    "Doktorat",
    "Seminarium",
  ]);
  await hoursFrom(page).selectOption({ label: "Doktorat" });
  await expect(hoursFrom(page)).toHaveValue("c0ffee01");
  await page.getByRole("button", { name: "Gotowe", exact: true }).click();

  // The next sync brings the hours; they can be read, not typed over.
  await page.reload();
  await settled(page);
  const today = box(page, `Godziny ${date(0)}, Clockify`);
  await expect(today).toHaveValue("1:30");
  await expect(today).toHaveAttribute("readonly", "");
  await expect(box(page, `Godziny ${date(1)}, Clockify`)).toHaveValue("2:30");
  await expect(box(page, `Godziny ${date(0)}`)).toHaveCount(0);
  await box(page, `Notatka ${date(0)}`).fill("Rozdział 2");
  await expect(box(page, `Notatka ${date(0)}`)).toHaveValue("Rozdział 2");

  await tabLink(page, "Biurko").click();
  await expect(box(page, "Badania: Godziny, Clockify")).toHaveValue("1:30");
  const week = page.getByRole("list", { name: "Godziny w tym tygodniu" });
  await expect(week.locator(".today .hours")).toHaveText("1:30");

  await menu(page, "Historia");
  const history = page.getByRole("complementary", { name: "Historia" });
  await expect(history).toContainText(`Po zmianie: 1:30`);
  await history.getByRole("button", { name: "Układ tabel" }).click();
  await expect(history).toContainText("Godziny w projekcie »Badania« biorą się teraz z Clockify");
  await history.getByRole("button", { name: "Zamknij", exact: true }).click();

  // Disconnected, the hours stay, and the project can take typed hours again.
  const again = await openClockify(page);
  await again.getByRole("button", { name: "Odłącz Clockify", exact: true }).click();
  await expect(again).toContainText("Wpisane już godziny zostaną.");
  await again.getByRole("button", { name: "Odłącz Clockify", exact: true }).click();
  await expect(again.getByLabel("Klucz API z Clockify")).toBeVisible();
  await again.getByRole("button", { name: "Zamknij", exact: true }).click();
  await expect(box(page, "Badania: Godziny, Clockify")).toHaveValue("1:30");

  await tabLink(page, "Badania").click();
  await menu(page, "Zmień układ");
  await expect(hoursFrom(page)).toHaveValue("c0ffee01");
  await hoursFrom(page).selectOption({ value: "" });
  await page.getByRole("button", { name: "Gotowe", exact: true }).click();
  await expect(box(page, `Godziny ${date(0)}`)).toHaveValue("1:30");
  await box(page, `Godziny ${date(0)}`).fill("2");
  await expect(box(page, `Godziny ${date(0)}`)).toHaveValue("2");
});
