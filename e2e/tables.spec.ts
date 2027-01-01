import { expect, test, type Page } from "@playwright/test";
import { dayKey } from "../src/core/dates";
import { parseCsv } from "../src/export/test-helpers";
import {
  onPhone,
  openApp,
  openTab,
  ownAccount,
  projectsNotebook,
  saveCopy,
  saveScreen,
  tabLink,
} from "./helpers.ts";

const today = new Date();
const month = today.getMonth() + 1;
const year = today.getFullYear();

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const historyPanel = (page: Page) => page.getByRole("complementary", { name: "Historia" });

/** One part of the view that changes the tables, by its heading: "Ta zakładka", "Kolumny"... */
const part = (page: Page, heading: string) =>
  page
    .locator(".build section")
    .filter({ has: page.getByRole("heading", { name: heading, exact: true, level: 2 }) });

/** The names of the columns, as their boxes show them. */
const columnNames = (page: Page) =>
  part(page, "Kolumny")
    .locator(".parts-list input")
    .evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).value));

/** An account without the assistant: its tables change only by hand. */
async function withoutAssistant(page: Page) {
  await page.route("**/api/me", async (route) => {
    const response = await route.fetch();
    const { user } = (await response.json()) as { user: Record<string, unknown> };
    await route.fulfill({ response, json: { user: { ...user, ai: false } } });
  });
}

async function openHistoryLayouts(page: Page) {
  await button(page, "Historia").click();
  const panel = historyPanel(page);
  await panel.getByRole("button", { name: "Układ tabel" }).click();
  return panel;
}

/** Brings back the layout from before the change History lists under this text. */
async function bringBack(page: Page, change: string) {
  const panel = await openHistoryLayouts(page);
  const item = panel.getByRole("listitem").filter({ hasText: change });
  await item.getByRole("button", { name: "Przywróć układ sprzed tej zmiany" }).click();
  await item.getByRole("button", { name: "Tak, przywróć" }).click();
  await expect(panel.getByRole("status")).toHaveText(
    "Przywrócono układ. Ta zmiana też jest zapisana w historii.",
  );
  // On a phone the panel covers the table.
  await panel.getByRole("button", { name: "Zamknij" }).click();
}

test("a table made by hand takes notes; its columns and its tab change, hide and come back", async ({
  page,
  baseURL,
}) => {
  test.slow();
  await withoutAssistant(page);
  await ownAccount(page, baseURL!);
  await openApp(page);
  await expect(button(page, "Asystent")).toHaveCount(0);
  await button(page, "Zmień tabele").click();
  await expect(page.getByText("Zmieniasz tabele: nazwy, kolejność i kolumny.")).toBeVisible();
  await expect(part(page, "Ta zakładka").getByRole("textbox")).toHaveValue("Praca");
  await expect(button(page, "W lewo: Praca")).toBeDisabled();
  // Black text also on a button that does nothing here and in the hints of empty boxes.
  const looks = await page.evaluate(() => {
    const idle = document.querySelector(".build button:disabled")!;
    const box = document.querySelector(".build input[placeholder]")!;
    return {
      button: getComputedStyle(idle).color,
      hint: getComputedStyle(box, "::placeholder").color,
    };
  });
  expect(looks).toEqual({ button: "rgb(0, 0, 0)", hint: "rgb(0, 0, 0)" });
  await saveScreen(page, "tables-open");

  // A column that another one is worked out from stays, and the view says why.
  await button(page, "Ukryj: Godz.").click();
  await expect(page.locator(".confirm")).toContainText("Ukryć kolumnę „Godz.”?");
  await button(page, "Tak, ukryj").click();
  await expect(page.getByRole("alert")).toHaveText(
    "Z tej kolumny liczy się inna kolumna albo podział tabeli, więc zostaje.",
  );
  await expect.poll(() => columnNames(page)).toEqual(["Start", "Godz.", "Narast.", "Plan"]);

  const form = part(page, "Nowa tabela");
  await form.getByRole("textbox", { name: "Nazwa nowej tabeli" }).fill("Spacery");
  await expect(form.getByRole("radio", { name: /^Dni miesiąca/ })).toBeChecked();
  await form.getByRole("textbox", { name: "Nazwa kolumny" }).fill("Kroki");
  await form.getByRole("combobox", { name: "Rodzaj: Kroki" }).selectOption("Liczba");
  await form.getByRole("checkbox", { name: "Suma na dole" }).check();
  await form.getByRole("button", { name: "Jeszcze jedna kolumna" }).click();
  await form.getByRole("textbox", { name: "Nazwa kolumny" }).nth(1).fill("Uwagi");
  await saveScreen(page, "tables-new");
  await button(page, "Utwórz tabelę").click();

  // The new table opens, ready for notes.
  await expect(tabLink(page, "Spacery")).toHaveAttribute("aria-current", "page");
  await expect(button(page, "Gotowe")).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Uwagi" }).first()).toBeVisible();
  const steps = (d: number) =>
    page.getByRole("textbox", { name: `Kroki ${d}.${month}.${year}`, exact: true });
  await steps(12).fill("12");
  await steps(13).fill("30");
  await steps(13).press("Tab");
  await expect(page.locator("tfoot").first()).toContainText("42");

  await button(page, "Zmień tabele").click();
  const notes = page.getByRole("textbox", { name: "Nazwa: Uwagi" });
  await notes.fill("Notatki");
  await notes.press("Enter");
  await expect.poll(() => columnNames(page)).toEqual(["Kroki", "Notatki"]);
  await button(page, "W lewo: Notatki").click();
  await expect.poll(() => columnNames(page)).toEqual(["Notatki", "Kroki"]);
  const columns = part(page, "Kolumny");
  await columns.getByRole("textbox", { name: "Nazwa kolumny" }).fill("Sen");
  await columns.getByRole("combobox", { name: "Rodzaj: Sen" }).selectOption("Godzina");
  await columns.getByRole("button", { name: "Dodaj kolumnę" }).click();
  await expect.poll(() => columnNames(page)).toEqual(["Notatki", "Kroki", "Sen"]);
  await expect(columns.getByRole("textbox", { name: "Nazwa kolumny" })).toHaveValue("");

  await button(page, "Ukryj: Kroki").click();
  await button(page, "Anuluj").click();
  await expect(page.locator(".confirm")).toHaveCount(0);
  await button(page, "Ukryj: Kroki").click();
  await expect(page.locator(".confirm")).toContainText(
    "Ukryć kolumnę „Kroki”? To, co w niej wpisano, zostaje zapisane.",
  );
  await saveScreen(page, "tables-hide-column");
  await button(page, "Tak, ukryj").click();
  await expect.poll(() => columnNames(page)).toEqual(["Notatki", "Sen"]);

  const title = part(page, "Ta zakładka").getByRole("textbox", { name: "Nazwa zakładki" });
  await title.fill("Spacery z psem");
  await title.press("Enter");
  await expect(tabLink(page, "Spacery z psem")).toHaveAttribute("aria-current", "page");
  await expect(button(page, "W prawo: Spacery z psem")).toBeDisabled();
  await button(page, "W lewo: Spacery z psem").click();
  await expect(page.getByRole("navigation").getByRole("link")).toHaveText([
    "Praca",
    "Waga",
    "Sport",
    "Wydarzenia",
    "Budżet",
    "Przepisy",
    "Spacery z psem",
    "Rachunki",
  ]);
  await button(page, "Gotowe").click();
  await expect(page.getByRole("columnheader", { name: "Sen" }).first()).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Kroki" })).toHaveCount(0);

  // What was typed in the hidden column comes back with the layout from before.
  await bringBack(page, "Ukryto kolumnę »Kroki« w zakładce »Spacery«");
  await expect(tabLink(page, "Spacery")).toHaveAttribute("aria-current", "page");
  await expect(steps(12)).toHaveValue("12");
  await expect(steps(13)).toHaveValue("30");
  await expect(page.locator("tfoot").first()).toContainText("42");

  // A hidden tab keeps its notes too: in the copy on disk, and when it comes back.
  await button(page, "Zmień tabele").click();
  await part(page, "Ta zakładka").getByRole("button", { name: "Ukryj: Spacery" }).click();
  await expect(page.locator(".confirm")).toContainText("Ukryć zakładkę „Spacery”?");
  await button(page, "Tak, ukryj").click();
  await expect(tabLink(page, "Spacery")).toHaveCount(0);
  // The first tab opens in its place, with no question left over from the one hidden.
  await expect(part(page, "Ta zakładka").getByRole("textbox")).toHaveValue("Praca");
  await expect(page.locator(".confirm")).toHaveCount(0);
  await button(page, "Gotowe").click();
  await button(page, "Historia").click();
  const copy = await saveCopy(
    page,
    historyPanel(page).getByRole("button", { name: "Zapisz kopię na dysk" }),
  );
  const hidden = parseCsv(copy.text("tabele/ukryte.csv")).map((row) => row[3]);
  expect(hidden).toEqual(expect.arrayContaining(["12", "30"]));
  await historyPanel(page).getByRole("button", { name: "Zamknij" }).click();
  await bringBack(page, "Ukryto zakładkę »Spacery«");
  await openTab(page, "Spacery");
  await expect(steps(12)).toHaveValue("12");
});

test("every other kind of new table opens ready for notes", async ({ page, baseURL }) => {
  test.slow();
  await withoutAssistant(page);
  await ownAccount(page, baseURL!);
  await openApp(page);
  /** Makes a table of the kind whose description starts so, with one column if it has any. */
  const make = async (title: string, kind: RegExp, column?: string) => {
    await button(page, "Zmień tabele").click();
    const form = part(page, "Nowa tabela");
    await form.getByRole("textbox", { name: "Nazwa nowej tabeli" }).fill(title);
    await form.getByRole("radio", { name: kind }).check();
    const columns = form.getByRole("textbox", { name: "Nazwa kolumny" });
    await expect(columns).toHaveCount(column ? 1 : 0);
    if (column) await columns.fill(column);
    await button(page, "Utwórz tabelę").click();
    await expect(tabLink(page, title)).toHaveAttribute("aria-current", "page");
    await expect(button(page, "Gotowe")).toHaveCount(0);
  };
  const type = async (name: string, value: string) => {
    const box = page.getByRole("textbox", { name, exact: true });
    await box.fill(value);
    await box.press("Tab");
  };

  await make("Książki", /^Lista/, "Tytuł");
  await type("Tytuł dopisz", "Lalka");
  await expect(page.getByRole("textbox", { name: "Tytuł 1", exact: true })).toHaveValue("Lalka");

  await make("Pomiary", /^Miesiące roku/, "Talia");
  await type(`Talia Styczeń ${year}`, "80");
  await expect(page.getByRole("textbox", { name: `Talia Styczeń ${year}` })).toHaveValue("80");

  await make("Ogród", /^Cały rok/);
  await type("dopisz nową pozycję", "Podlewanie");
  await type(`Podlewanie 3.${month}`, "x");
  await expect(page.getByRole("textbox", { name: `Podlewanie 3.${month}` })).toHaveValue("×");
  await saveScreen(page, "tables-new-year");

  // The notes are on the device after a reload, each in its own new tab.
  await page.reload();
  await openTab(page, "Książki");
  await expect(page.getByRole("textbox", { name: "Tytuł 1", exact: true })).toHaveValue("Lalka");
  await openTab(page, "Ogród");
  await expect(page.getByRole("textbox", { name: `Podlewanie 3.${month}` })).toHaveValue("×");
});

test("the rows of a whole year go up, down and out of sight, and keep their marks", async ({
  page,
  baseURL,
}) => {
  test.slow();
  await ownAccount(page, baseURL!);
  await openApp(page);
  await openTab(page, "Sport");
  // With the assistant, changing by hand waits in History, beside the versions of the layout.
  await expect(button(page, "Zmień tabele")).toHaveCount(0);
  const panel = await openHistoryLayouts(page);
  await panel.getByRole("button", { name: "Zmień tabele ręcznie" }).click();
  await expect(panel).toBeHidden();

  const rows = part(page, "Wiersze");
  const shown = rows.locator("ul").first().locator(".name");
  await expect(shown).toHaveText([
    "Bieganie (km) · Wytrzymałość",
    "Basen · Wytrzymałość",
    "Nogi · Siłownia",
  ]);
  await expect(
    rows.getByText("Nowe wiersze dopisujesz i ich nazwy zmieniasz w samej tabeli, po „Gotowe”."),
  ).toBeVisible();
  // A row moves only among the rows of its group.
  await expect(button(page, "Wyżej: Bieganie (km)")).toBeDisabled();
  await expect(button(page, "Niżej: Basen")).toBeDisabled();
  await expect(button(page, "Wyżej: Nogi")).toBeDisabled();
  await expect(button(page, "Niżej: Nogi")).toBeDisabled();
  await button(page, "Niżej: Bieganie (km)").click();
  await expect(shown).toHaveText([
    "Basen · Wytrzymałość",
    "Bieganie (km) · Wytrzymałość",
    "Nogi · Siłownia",
  ]);
  await button(page, "Ukryj: Basen").click();
  await expect(shown).toHaveText(["Bieganie (km) · Wytrzymałość", "Nogi · Siłownia"]);
  await expect(rows.getByRole("heading", { name: "Ukryte wiersze" })).toBeVisible();
  await saveScreen(page, "tables-rows");
  await button(page, "Gotowe").click();

  const names = () =>
    page
      .locator("th.name textarea")
      .evaluateAll((boxes) =>
        boxes.map((box) => (box as HTMLTextAreaElement).value).filter(Boolean),
      );
  await expect.poll(names).toEqual(["Bieganie (km)", "Nogi"]);
  await expect(
    page.getByRole("textbox", { name: `Bieganie (km) 1.${month}`, exact: true }),
  ).toHaveValue("5");

  await button(page, "Historia").click();
  const copy = await saveCopy(page, panel.getByRole("button", { name: "Zapisz kopię na dysk" }));
  const hidden = parseCsv(copy.text("tabele/ukryte.csv"));
  const basen = hidden.filter((row) => row[0] === "sport" && row[1] === "0000000012");
  expect(basen.map((row) => [row[2], row[3]])).toEqual(
    expect.arrayContaining([
      ["name", "Basen"],
      [dayKey(year, month, 2), "×"],
    ]),
  );

  await panel.getByRole("button", { name: "Układ tabel" }).click();
  await panel.getByRole("button", { name: "Zmień tabele ręcznie" }).click();
  await button(page, "Pokaż: Basen").click();
  await expect(shown).toHaveText([
    "Basen · Wytrzymałość",
    "Bieganie (km) · Wytrzymałość",
    "Nogi · Siłownia",
  ]);
  await expect(rows.getByRole("heading", { name: "Ukryte wiersze" })).toHaveCount(0);
  await button(page, "Gotowe").click();
  await expect.poll(names).toEqual(["Basen", "Bieganie (km)", "Nogi"]);
  await expect(page.getByRole("textbox", { name: `Basen 2.${month}`, exact: true })).toHaveValue(
    "×",
  );
});

test("the empty row at the bottom of a table says what it is for", async ({ page, baseURL }) => {
  await ownAccount(page, baseURL!);
  await openApp(page);
  await openTab(page, "Sport");
  // One under each group: Wytrzymałość and Siłownia.
  const empty = page.locator("tr.new > th.name textarea");
  await expect(empty).toHaveCount(2);
  // The hint doesn't make the column of names wider: the table is as wide without it.
  const table = page.locator("table.grid");
  const width = () => table.evaluate((grid) => grid.getBoundingClientRect().width);
  const withHint = await width();
  await empty.evaluateAll((boxes) => boxes.forEach((box) => box.removeAttribute("placeholder")));
  expect(await width()).toBe(withHint);

  await page.reload();
  const hints = page.getByPlaceholder("dopisz…", { exact: true });
  await expect(hints).toHaveCount(2);
  // Black, as all text is, and set apart by its slant.
  const look = await hints.first().evaluate((box) => {
    const style = getComputedStyle(box, "::placeholder");
    return [style.color, style.fontStyle];
  });
  expect(look).toEqual(["rgb(0, 0, 0)", "italic"]);
  await hints.first().fill("Rower");
  await expect(page.getByRole("textbox", { name: `Rower 1.${month}`, exact: true })).toBeVisible();

  await openTab(page, "Budżet");
  await expect(page.getByPlaceholder("dopisz…", { exact: true }).first()).toBeVisible();
});

test("a notebook of projects keeps its own way of changing, without the paper one", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await button(page, "Więcej").click();
  const panel = await openHistoryLayouts(page);
  await expect(panel.getByRole("heading", { name: "Historia" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Zmień tabele ręcznie" })).toHaveCount(0);
});

test("a row just added keeps the cursor when its name is deleted letter by letter", async ({
  page,
  baseURL,
}) => {
  await withoutAssistant(page);
  await ownAccount(page, baseURL!);
  await openApp(page);
  await button(page, "Zmień tabele").click();
  const form = part(page, "Nowa tabela");
  await form.getByRole("textbox", { name: "Nazwa nowej tabeli" }).fill("Ogród");
  await form.getByRole("radio", { name: /^Cały rok/ }).check();
  await button(page, "Utwórz tabelę").click();
  await expect(tabLink(page, "Ogród")).toHaveAttribute("aria-current", "page");

  const box = (name: string) => page.getByRole("textbox", { name, exact: true });
  const typeAgain = async (typo: string, name: string) => {
    await box("dopisz nową pozycję").click();
    await page.keyboard.type(typo);
    await expect(box(typo)).toBeFocused();
    for (let i = 0; i < typo.length; i++) await page.keyboard.press("Backspace");
    await page.keyboard.type(name);
    await expect(box(name)).toBeFocused();
    await expect(box(typo)).toHaveCount(0);
    await expect(box("dopisz nową pozycję")).toHaveValue("");
  };
  await typeAgain("Podlwanie", "Podlewanie");
  await openTab(page, "Budżet");
  await typeAgain("Czysz", "Czynsz");

  await page.reload();
  await expect(box("Czynsz")).toHaveValue("Czynsz");
  await openTab(page, "Ogród");
  await expect(box("Podlewanie")).toHaveValue("Podlewanie");
});

test("today stays in sight when History opens beside a whole year, unless another day was chosen", async ({
  page,
  baseURL,
}) => {
  test.skip(onPhone(page), "On a phone History covers the whole screen.");
  // A low window, so that the rows scroll as well.
  await page.setViewportSize({ width: 1366, height: 420 });
  await ownAccount(page, baseURL!);
  await page.clock.setFixedTime(new Date(2026, 11, 30, 12));
  await openApp(page, { id: "sport", title: "Sport" });
  const today = page.locator("table th.today");
  await expect(today).toBeInViewport({ ratio: 1 });
  // Down at the last rows: only the columns move, never the rows.
  const scroller = page.locator("div.scroll");
  const top = await scroller.evaluate((box) => {
    box.scrollTop = box.scrollHeight;
    return box.scrollTop;
  });
  expect(top).toBeGreaterThan(0);

  await button(page, "Historia").click();
  await expect(historyPanel(page)).toBeVisible();
  await expect(today).toBeInViewport({ ratio: 1 });
  expect(await scroller.evaluate((box) => box.scrollTop)).toBe(top);

  // A day scrolled to on purpose stays in sight when History closes and opens again.
  await button(page, "Historia").click();
  await expect(historyPanel(page)).toHaveCount(0);
  await scroller.evaluate((box) => (box.scrollLeft = 0));
  await button(page, "Historia").click();
  await expect(historyPanel(page)).toBeVisible();
  expect(await scroller.evaluate((box) => box.scrollLeft)).toBe(0);
});

test("a whole year can show the days of the month first and the twelve months after them", async ({
  page,
  baseURL,
}) => {
  await ownAccount(page, baseURL!);
  await page.clock.setFixedTime(new Date(2027, 0, 1, 12));
  await openApp(page, { id: "sport", title: "Sport" });
  const heads = page.locator("table.items thead tr").first().locator("th");
  await expect(heads.nth(1)).toHaveText("I");
  await expect(heads.last()).toHaveText("Styczeń");

  // As the assistant does when asked.
  await page.evaluate(async () => {
    const post = (url: string, body: unknown) =>
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-account": "1" },
        body: JSON.stringify(body),
      }).then((res) => res.json());
    const { layout } = await post("/api/sync", { cursor: 0, layoutVersion: 0, cells: [] });
    const pages = layout.data.pages.map((p: { id: string }) =>
      p.id === "sport" ? { ...p, months: "last" } : p,
    );
    await post("/api/layout", { base: layout.version, layout: { ...layout.data, pages } });
  });
  await page.reload();
  await expect(heads.nth(1)).toHaveText("1");
  await expect(heads.nth(32)).toHaveText("Styczeń");
  await expect(heads.nth(33)).toHaveText("I");
  await expect(heads.last()).toHaveText("Rok");
  // Every row has its cells in the same order as the heads.
  const row = page.locator("table.items tbody tr:not(.group)").first();
  await expect(row.locator("td").nth(31)).toHaveClass(/year/);
  await expect(row.locator("td").last()).toHaveClass(/year/);
});
