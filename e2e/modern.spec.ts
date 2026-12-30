import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  openApp,
  openNewProject,
  projectsNotebook,
  readPage,
  saveScreen,
  settled,
  tabLink,
  type ShownText,
} from "./helpers.ts";

const smallestFont = 16;
/** WCAG's least contrast for text of an ordinary size. */
const leastContrast = 4.5;

const menuButton = (page: Page) => page.getByRole("button", { name: "Więcej", exact: true });

const luminance = (color: string) => {
  const [r, g, b] = /^rgba?\((\d+), (\d+), (\d+)/
    .exec(color)!
    .slice(1, 4)
    .map((c) => Number(c) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (text: ShownText) => {
  const [light, dark] = [luminance(text.color), luminance(text.background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};

/** Text that is too small, too faint or wider than the window, as a list to read in a failure. */
async function problems(page: Page) {
  const { texts, pageWidth, viewWidth } = await readPage(page);
  const found = texts.flatMap((text) => {
    const says: string[] = [];
    if (text.fontSize < smallestFont) says.push(`${text.fontSize}px`);
    const ratio = contrast(text);
    if (text.opacity < 1 || ratio < leastContrast) {
      says.push(
        `${text.color} on ${text.background} (${ratio.toFixed(2)}:1, opacity ${text.opacity})`,
      );
    }
    return says.length ? [`${text.element}: ${says.join(", ")}`] : [];
  });
  if (pageWidth > viewWidth + 1) found.push(`the page is ${pageWidth}px wide in ${viewWidth}px`);
  // A page of projects scrolls in a box of its own, under the tabs.
  const inner = await page
    .locator(".modern-page")
    .evaluateAll((boxes) => boxes.map((box) => box.scrollWidth - box.clientWidth));
  if (inner.some((more) => more > 1)) found.push(`the page scrolls sideways by ${inner}px`);
  return found;
}

test("the desk and a project read well and fit the screen", async ({ page, baseURL }) => {
  await projectsNotebook(page, baseURL!);
  expect.soft(await problems(page), "the desk").toEqual([]);
  await saveScreen(page, "modern-desk");

  await tabLink(page, "Badania").click();
  await expect(page.getByRole("heading", { name: "Badania", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    /^Dziennik/,
    "Wyniki",
    "Literatura",
    "Zrozumienie",
    "Pomysły",
  ]);
  await settled(page);
  expect.soft(await problems(page), "the project").toEqual([]);
  await saveScreen(page, "modern-project");

  await menuButton(page).click();
  await settled(page);
  expect.soft(await problems(page), "the menu").toEqual([]);
  await saveScreen(page, "modern-menu");

  await page.getByRole("button", { name: "Historia", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Historia" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Zacznij od nowa" })).toBeVisible();
  await settled(page);
  expect.soft(await problems(page), "History").toEqual([]);
  await saveScreen(page, "modern-history");

  // On a phone a panel covers the whole screen, the menu too.
  const history = page.getByRole("complementary", { name: "Historia" });
  await history.getByRole("button", { name: "Zamknij" }).click();
  await menuButton(page).click();
  await page.getByRole("button", { name: "Linki do czytania", exact: true }).click();
  const links = page.getByRole("complementary", { name: "Linki do czytania" });
  await links.getByRole("textbox", { name: "Dla kogo" }).fill("Promotor");
  await links.getByRole("button", { name: "Utwórz link" }).click();
  await expect(links.getByRole("status")).toBeVisible();
  await settled(page);
  expect.soft(await problems(page), "Share links").toEqual([]);
  await saveScreen(page, "modern-share-links");
});

test("the page a share link opens reads well and fits, for a project used for a year", async ({
  page,
  baseURL,
}) => {
  await page
    .context()
    .addCookies([{ name: "demo", value: `projects-${randomUUID()}`, url: baseURL! }]);
  const made = await page.request.post("/api/share-links", {
    headers: { "x-account": "1" },
    data: { page: "badania", label: "Promotor" },
  });
  const { key } = (await made.json()) as { key: string };
  await page.goto(`/share#${key}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Badania");
  await settled(page);
  expect.soft(await problems(page), "a shared project").toEqual([]);
  await saveScreen(page, "share-project");

  await page
    .locator(".outline")
    .getByRole("link", { name: /^Wyniki/ })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Wyniki");
  await settled(page);
  expect.soft(await problems(page), "a shared section alone").toEqual([]);
  await saveScreen(page, "share-section");
});

test("a desk with tasks, NOW, the week's hours and today's lines reads well and fits", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await openNewProject(page);
  await page.getByRole("button", { name: "Sport", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sport" })).toBeVisible();
  await tabLink(page, "Biurko").click();
  const box = (name: string) => page.getByRole("textbox", { name, exact: true });
  for (const task of [
    "Read the paper on anti-aliased splatting",
    "Ask about GPU hours",
    "Run the ablation on the outdoor scenes",
    "Fix the scene loader",
  ]) {
    await box("Nowe zadanie").fill(task);
    await box("Nowe zadanie").press("Enter");
  }
  await page.getByRole("button", { name: "Teraz: Run the ablation on the outdoor scenes" }).click();
  await page.getByRole("button", { name: "Zrobione: Fix the scene loader" }).click();
  await box("Badania: Godziny").fill("3,5");
  await box("Badania: Notatka").fill("Ablation is running. Loader bug: coordinate convention.");
  await box("Sport: Trening").fill("back and biceps");
  await box("Sport: Bieg").fill("5K slow pace");
  await box("Sport: Waga").fill("81,4");
  await page.getByRole("heading", { level: 1 }).click();
  await expect(page.locator(".week-total b")).toHaveText("3,5 h");
  await settled(page);
  expect.soft(await problems(page), "a full desk").toEqual([]);
  await saveScreen(page, "modern-desk-full");
});

test("a project with notes, numbers and links in it reads well and fits the screen", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!, "Sport");
  await tabLink(page, "Sport").click();
  const day = new Date();
  const box = (field: string) =>
    page.getByRole("textbox", {
      name: `${field} ${day.getDate()}.${day.getMonth() + 1}.${day.getFullYear()}`,
      exact: true,
    });
  await box("Trening").fill("back and biceps, then a long stretch for the shoulders");
  await box("Bieg").fill("5K slow pace");
  await box("Waga").fill("81,4");
  day.setDate(day.getDate() - 1);
  await box("Bieg").fill("run 5K");
  const add = page.getByRole("textbox", { name: "Nowy wpis: Rekordy" });
  await add.fill("Bench press 80 kg");
  await add.press("Enter");
  await page
    .getByRole("textbox", { name: "Treść" })
    .fill("Three sets of five. Video: https://example.org/videos/bench-press-80-kg");
  await page.getByRole("heading", { level: 1 }).click();
  await expect(page.getByRole("link", { name: "Bench press 80 kg" })).toBeVisible();
  await settled(page);
  expect.soft(await problems(page), "a project with notes").toEqual([]);
  await saveScreen(page, "modern-sport");

  await page
    .getByRole("link", { name: /^Rekordy/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Rekordy" })).toBeVisible();
  await settled(page);
  expect.soft(await problems(page), "a section alone").toEqual([]);
  await saveScreen(page, "modern-section");
});

test("a Sport project's summary of weeks, months and records reads well and fits", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 29, 12));
  await projectsNotebook(page, baseURL!, "Sport");
  await tabLink(page, "Sport").click();
  const box = (name: string) => page.getByRole("textbox", { name, exact: true });
  for (const [day, training, run, weight] of [
    ["21", "plecy i biceps", "", "82"],
    ["23", "Nogi, pośladki; przedramiona + klatka/triceps & łydki", "5K slow pace", ""],
    ["24", "odpoczynek", "", "81,9"],
    ["26", "", "10 km", ""],
    ["28", "plecy, biceps", "", "81,6"],
    ["29", "back and biceps, then a long stretch for the shoulders", "run 5K", "81,4"],
  ]) {
    if (training) await box(`Trening ${day}.12.2026`).fill(training);
    if (run) await box(`Bieg ${day}.12.2026`).fill(run);
    if (weight) await box(`Waga ${day}.12.2026`).fill(weight);
  }
  for (const [minute, title] of [
    "Wyciskanie 80 kg",
    "Martwy ciąg: 120 kg",
    "Obwód bicepsa 38 cm",
  ].entries()) {
    await page.clock.setFixedTime(new Date(2026, 11, 29, 12, minute));
    await box("Nowy wpis: Rekordy").fill(title);
    await box("Nowy wpis: Rekordy").blur();
  }
  const summary = page.locator("section.training");
  await expect(summary.locator(".line")).toHaveCount(4);
  await summary.scrollIntoViewIfNeeded();
  await settled(page);
  expect.soft(await problems(page), "a summary of training").toEqual([]);
  await saveScreen(page, "modern-sport-summary");
});

test("changing the structure of a project and of the desk reads well and fits", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await openNewProject(page);
  await page.getByRole("button", { name: "Sport", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sport" })).toBeVisible();
  await menuButton(page).click();
  await page.getByRole("button", { name: "Zmień układ", exact: true }).click();
  const name = page.getByRole("textbox", { name: "Nazwa: Rekordy", exact: true });
  await name.fill("Rekordy i pomiary ciała co miesiąc");
  await name.press("Enter");
  await page.getByRole("button", { name: "Ukryj: Rekordy i pomiary ciała co miesiąc" }).click();
  await expect(page.getByText("Ukryta, bez wpisów. Wróci z „pokaż”.")).toBeVisible();
  await settled(page);
  expect.soft(await problems(page), "a project's structure").toEqual([]);
  await saveScreen(page, "modern-build-project");

  await tabLink(page, "Biurko").click();
  await expect(page.getByRole("heading", { level: 2, name: "Projekty" })).toBeVisible();
  // While the desk is being changed, its form for a new project is open at once.
  await expect(page.getByRole("textbox", { name: "Nazwa nowego projektu" })).toBeVisible();
  await settled(page);
  expect.soft(await problems(page), "the desk's structure").toEqual([]);
  await saveScreen(page, "modern-build-desk");
});

test("the menu holds History, the assistant, share links, Clockify, the structure and, while nothing is written, Start again", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await menuButton(page).click();
  const items = page.getByRole("navigation").getByRole("listitem");
  await expect(items).toHaveText([
    "Historia",
    "Asystent",
    "Linki do czytania",
    "Clockify",
    "Zmień układ",
    "Zacznij od nowa",
  ]);
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);

  await menuButton(page).click();
  await page.getByRole("button", { name: "Asystent", exact: true }).click();
  const assistant = page.getByRole("complementary", { name: "Asystent" });
  await expect(assistant).toBeVisible();
  await expect(items).toHaveCount(0);
  // On a phone the panel covers the whole screen, the menu too.
  await assistant.getByRole("button", { name: "Zamknij" }).click();

  await menuButton(page).click();
  await page.getByRole("button", { name: "Zacznij od nowa" }).click();
  await expect(page.getByRole("heading", { name: "Od czego chcesz zacząć?" })).toBeVisible();
  await page.getByRole("button", { name: "Wróć", exact: true }).click();
  await expect(tabLink(page, "Biurko")).toHaveAttribute("aria-current", "page");
});

test("a notebook of projects is dark before the app has loaded", async ({ page, baseURL }) => {
  await projectsNotebook(page, baseURL!);
  await page.route(/\/src\/main\.tsx/, (route) => route.abort());
  await page.reload();
  const html = page.locator("html");
  await expect(html).toHaveClass("modern");
  await expect(html).toHaveCSS("background-color", "rgb(15, 18, 21)");
  await expect(page.getByRole("navigation")).toHaveCount(0);
});

test("a notebook of tables loads none of the modern code", async ({ page }) => {
  const requested: string[] = [];
  page.on("request", (request) => requested.push(new URL(request.url()).pathname));
  await openApp(page);
  await expect(page.locator("html")).not.toHaveClass("modern");
  expect(requested.filter((path) => path.startsWith("/src/modern/"))).toEqual([]);
  expect(requested).toContain("/src/app/App.tsx");
});
