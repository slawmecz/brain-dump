import { expect, test, type Browser, type Page, type Request } from "@playwright/test";
import { monthName, shortDate } from "../src/core/dates";
import { newRowId } from "../src/core/sheet";
import { projectsNotebook, readPage, saveScreen, sentToServer, tabLink } from "./helpers.ts";

const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });

/** A journal's box for today, named as the app names it: "Godziny 29.12.2026". */
function todayBox(page: Page, field: string) {
  const date = new Date();
  return box(page, `${field} ${date.getDate()}.${date.getMonth() + 1}.${date.getFullYear()}`);
}

const TASK = "Book the GPU cluster";
const FINDING =
  'Run 41 <script>window.ran = 1</script><img src=x onerror="window.ran = 2"> ' +
  "javascript:window.ran=3 https://example.org/runs/41";
const GONE = "Ten link niczego nie otwiera. Może został wyłączony.";

async function openLinks(page: Page) {
  await page.getByRole("button", { name: "Więcej", exact: true }).click();
  await page.getByRole("button", { name: "Linki do czytania", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Linki do czytania" });
  await expect(panel).toBeVisible();
  return panel;
}

/** A task on the desk, and a project with a day and a finding, all of it on the server. */
async function writeNotes(page: Page) {
  const sent = Promise.all([TASK, "Loader fixed", FINDING].map((v) => sentToServer(page, v)));
  await box(page, "Nowe zadanie").fill(TASK);
  await box(page, "Nowe zadanie").press("Enter");
  await tabLink(page, "Badania").click();
  await expect(page.getByRole("heading", { level: 1, name: "Badania" })).toBeVisible();
  await todayBox(page, "Godziny").fill("3");
  await todayBox(page, "Notatka").fill("Loader fixed");
  await box(page, "Nowy wpis: Wyniki").fill("Loader bug");
  await box(page, "Nowy wpis: Wyniki").press("Enter");
  await box(page, "Treść").fill(FINDING);
  await page.getByRole("heading", { level: 1 }).click();
  await sent;
}

/** Another person's browser: nothing of the owner's, on the same screen. */
function someoneElse(browser: Browser) {
  const { viewport, deviceScaleFactor, isMobile, hasTouch, locale, baseURL } =
    test.info().project.use;
  return browser.newContext({ viewport, deviceScaleFactor, isMobile, hasTouch, locale, baseURL });
}

const apiCalls = (requests: Request[]) =>
  requests.filter((r) => new URL(r.url()).pathname.startsWith("/api/"));

test("a link shows one project to whoever has it, read-only, and leaves nothing behind", async ({
  page,
  browser,
  browserName,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  await writeNotes(page);

  const panel = await openLinks(page);
  await expect(panel.getByText("Nie ma jeszcze żadnego linku.")).toBeVisible();
  await panel.getByRole("textbox", { name: "Dla kogo" }).fill("Promotor");
  await panel.getByRole("button", { name: "Utwórz link" }).click();
  await expect(panel.getByRole("status")).toHaveText(
    "Link dla: Promotor. Skopiuj go teraz, bo widać go tylko ten jeden raz.",
  );
  const address = await panel.getByRole("textbox", { name: "Promotor", exact: true }).inputValue();
  expect(address).toMatch(new RegExp(`^${baseURL}/share#[\\w-]{22}$`));
  const key = address.split("#")[1];
  const thisYear = new Date().getFullYear();
  const today = shortDate(Date.now(), "pl", thisYear);
  await expect(panel.locator(".links:not(.off) li p")).toHaveText([
    `Promotor · Badania · utworzony ${today} · jeszcze nieotwarty`,
  ]);
  // Only Chrome lets a test read the clipboard; elsewhere the button says it was copied.
  const chrome = browserName === "chromium";
  if (chrome) await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await panel.getByRole("button", { name: "Kopiuj" }).click();
  await expect(panel.getByRole("button", { name: "Skopiowano" })).toBeVisible();
  if (chrome) expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await saveScreen(page, "share-link-made");

  // The owner opens it in the browser they are signed in with: still no cookie goes with it.
  const own = await page.context().newPage();
  const ownRequests: Request[] = [];
  own.on("request", (r) => ownRequests.push(r));
  await own.goto(address);
  await expect(own.getByRole("heading", { level: 1 })).toHaveText("Badania");
  const [asked] = apiCalls(ownRequests);
  expect(apiCalls(ownRequests)).toHaveLength(1);
  expect(new URL(asked.url()).pathname).toBe("/api/share");
  const headers = await asked.allHeaders();
  expect(headers["share-key"]).toBe(key);
  expect(headers.cookie).toBeUndefined();
  await own.close();

  const reader = await someoneElse(browser);
  const view = await reader.newPage();
  const requests: Request[] = [];
  view.on("request", (r) => requests.push(r));
  const answered = view.waitForResponse((r) => new URL(r.url()).pathname === "/api/share");
  await view.goto(address);
  await expect(view.getByRole("heading", { level: 1 })).toHaveText("Badania");
  await expect(view).toHaveTitle("Badania");
  await expect(view.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
  const month = monthName({ year: thisYear, month: new Date().getMonth() + 1 }, "pl", thisYear);
  await expect(view.locator(".journal h3")).toHaveText([`${month} · 3:00 h`]);
  // A day as the owner sees it: its boxes, and under them the finding made that day, which
  // opens its section at that finding, as in the app.
  await expect(view.locator(".day .box")).toHaveText(["3 h", "Loader fixed"]);
  await expect(view.locator(".day .made p")).toHaveText("Loader bug Wyniki");
  const made = view.locator(".day .made").getByRole("link", { name: "Loader bug" });
  await expect(made).toHaveAttribute("href", new RegExp(`^#${key}/wyniki/[0-9a-z]{13}$`));
  await made.click();
  await expect(view.getByRole("heading", { level: 1 })).toHaveText("Wyniki");
  await expect(view.locator(".entry p")).toHaveText(FINDING);
  await expect(view.locator(".entry")).toBeInViewport();
  await saveScreen(view, "share-day-opened");
  await view.goBack();
  await expect(view.getByRole("heading", { level: 1 })).toHaveText("Badania");
  await expect(view.locator(".outline")).toHaveText(
    "Dziennik · Wyniki · Literatura · Zrozumienie · Pomysły",
  );

  // The finding is text: nothing in it runs, and only the web address is a link.
  const entry = view.locator(".entry");
  await expect(entry.locator("h3")).toHaveText(`Loader bug${today}`);
  // A section is a list of titles: an entry's text opens with a click on it.
  await expect(entry.locator("p")).toBeHidden();
  await entry.locator("summary").click();
  await expect(entry.locator("p")).toBeVisible();
  await expect(view.locator('a[href^="javascript"]')).toHaveCount(0);
  await expect(view.locator("article script, article img")).toHaveCount(0);
  expect(await view.evaluate(() => (window as { ran?: number }).ran)).toBeUndefined();
  await expect(entry.locator("p")).toHaveText(FINDING);
  const link = entry.getByRole("link");
  await expect(link).toHaveText("https://example.org/runs/41");
  await expect(link).toHaveAttribute("href", "https://example.org/runs/41");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");

  // Nothing of the desk, on the page or in what the server sent.
  await expect(view.locator("body")).not.toContainText(TASK);
  expect(await (await answered).text()).not.toContain(TASK);

  // Every request goes to the app's own server, and the key is never in an address: it stays
  // after the "#", which the browser does not send.
  const origin = new URL(baseURL!).origin;
  for (const r of requests) {
    const url = new URL(r.url());
    expect(url.origin).toBe(origin);
    expect(url.pathname + url.search).not.toContain(key);
  }
  expect(apiCalls(requests).map((r) => new URL(r.url()).pathname)).toEqual(["/api/share"]);

  // Large enough to read, and as wide as the screen at most.
  const facts = await readPage(view);
  expect(facts.pageWidth).toBeLessThanOrEqual(facts.viewWidth);
  expect(facts.texts.filter((t) => t.fontSize < 16)).toEqual([]);
  await saveScreen(view, "share-page");

  // On paper: the project without the links that only move around the page.
  await view.emulateMedia({ media: "print" });
  await expect(view.locator(".outline")).toBeHidden();
  await expect(entry).toBeVisible();
  await expect(view.locator(".day")).toBeVisible();
  await saveScreen(view, "share-print");
  await view.emulateMedia({ media: "screen" });

  // A section alone, back to the project and forward again, then a reload: the page and its
  // sections come from one answer, and a reload asks again.
  await view.locator(".outline").getByRole("link", { name: "Wyniki" }).click();
  await expect(view).toHaveURL(`${address}/wyniki`);
  await expect(view.getByRole("heading", { level: 1 })).toHaveText("Wyniki");
  await expect(view.locator(".entry h3")).toHaveText([`Loader bug${today}`]);
  await view.goBack();
  await expect(view.getByRole("heading", { level: 1 })).toHaveText("Badania");
  await view.goForward();
  await expect(view.getByRole("heading", { level: 1 })).toHaveText("Wyniki");
  await view.reload();
  await expect(view.getByRole("heading", { level: 1 })).toHaveText("Wyniki");
  await view.getByRole("link", { name: "Badania", exact: true }).click();
  await expect(view.getByRole("heading", { level: 1 })).toHaveText("Badania");
  expect(apiCalls(requests)).toHaveLength(2);

  // Nothing is kept: no cookie, no storage of any kind, no service worker.
  expect(await reader.storageState({ indexedDB: true })).toEqual({ cookies: [], origins: [] });
  expect(
    await view.evaluate(async () => ({
      session: sessionStorage.length,
      databases: (await indexedDB.databases()).length,
      workers: (await navigator.serviceWorker.getRegistrations()).length,
    })),
  ).toEqual({ session: 0, databases: 0, workers: 0 });

  // The owner sees that it was opened, and never the key again.
  await panel.getByRole("button", { name: "Zamknij" }).click();
  const again = await openLinks(page);
  await expect(again.locator(".links:not(.off) li p")).toHaveText([
    new RegExp(`^Promotor · Badania · utworzony ${today} · otwarty \\d+ \\S+$`),
  ]);
  await expect(again.getByRole("textbox", { name: "Promotor" })).toHaveCount(0);
  expect(await page.content()).not.toContain(key);

  // Switched off, it opens nothing at once.
  await again.getByRole("button", { name: "Wyłącz link dla: Promotor" }).click();
  await expect(again.getByText(/^Wyłączyć link dla: Promotor\?/)).toBeVisible();
  await again.getByRole("button", { name: "Tak, wyłącz" }).click();
  await expect(again.getByRole("heading", { level: 3, name: "Wyłączone" })).toBeVisible();
  await expect(again.locator(".links:not(.off) li")).toHaveCount(0);
  await expect(again.locator(".links.off li")).toHaveText([
    `Promotor · Badania · wyłączony ${today}`,
  ]);
  await saveScreen(page, "share-link-off");
  await view.reload();
  await expect(view.getByText(GONE)).toBeVisible();
  await expect(view.locator("article")).toHaveCount(0);
  await reader.close();
});

test("a linked project of quotes shows each whole, newest first, with its day", async ({
  page,
}) => {
  const thisYear = new Date().getFullYear();
  const first = new Date(thisYear, 0, 1, 9).getTime();
  const second = new Date(thisYear, 0, 2, 9).getTime();
  const project = {
    lang: "pl",
    numbers: "pl",
    title: "Na co dzień",
    sections: [{ id: "cytaty", title: "Cytaty", kind: "quotes" }],
    cells: [
      { row: `cytaty/${newRowId(first)}`, col: "text", value: "Kto pyta, nie błądzi.\nprzysłowie" },
      { row: `cytaty/${newRowId(second)}`, col: "text", value: "Carpe diem." },
    ],
  };
  await page.route("**/api/share", (route) => route.fulfill({ json: project }));
  await page.goto(`/share#${"A".repeat(22)}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Na co dzień");
  // Nothing but quotes: no heading saying it again, and nothing to open.
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);
  await expect(page.locator("details")).toHaveCount(0);
  await expect(page.locator(".quote p")).toHaveText([
    "Carpe diem.",
    /^Kto pyta, nie błądzi\.\s+przysłowie$/,
  ]);
  await expect(page.locator(".quote .date")).toHaveText([
    shortDate(second, "pl", thisYear),
    shortDate(first, "pl", thisYear),
  ]);
  const facts = await readPage(page);
  expect(facts.texts.filter((t) => t.fontSize < 16)).toEqual([]);
  await saveScreen(page, "share-quotes");
});

test("a linked entry far down a long section opens at the top of the screen", async ({ page }) => {
  // Fifty findings made one morning, newest first: run 25 has half of them above it.
  const start = new Date(2026, 5, 30, 9).getTime();
  const rows = Array.from({ length: 50 }, (_, n) => `wyniki/${newRowId(start + n * 60_000)}`);
  const project = {
    lang: "pl",
    numbers: "pl",
    title: "Badania",
    sections: [
      { id: "dziennik", title: "Dziennik", kind: "journal" },
      { id: "wyniki", title: "Wyniki", kind: "notes" },
    ],
    cells: rows.flatMap((row, n) => [
      { row, col: "title", value: `Run ${n + 1}` },
      { row, col: "text", value: `What run ${n + 1} showed.` },
    ]),
  };
  await page.route("**/api/share", (route) => route.fulfill({ json: project }));
  await page.goto(`/share#${"A".repeat(22)}`);
  await page.locator(".day .made").getByRole("link", { name: "Run 25" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Wyniki");
  const opened = page.locator(".entry[open]");
  await expect(opened).toHaveCount(1);
  await expect(opened.locator("h3")).toHaveText(/^Run 25/);
  await expect(opened.locator("p")).toHaveText("What run 25 showed.");
  const fromTop = () => opened.evaluate((el) => el.getBoundingClientRect().top);
  await expect.poll(async () => Math.abs(await fromTop())).toBeLessThan(1.5);
});

test("the page says when a link opens nothing, is used up for today or can't be reached", async ({
  page,
  baseURL,
}) => {
  const requests: Request[] = [];
  page.on("request", (r) => requests.push(r));
  // Not a key at all: nothing is asked.
  await page.goto("/share");
  await expect(page.getByText(GONE)).toBeVisible();
  await page.goto("/share#not-a-key");
  await expect(page.getByText(GONE)).toBeVisible();
  expect(apiCalls(requests)).toEqual([]);

  // A key of the right form that no link has: the one request so far.
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/share");
  await page.goto(`/share#${"A".repeat(43)}`);
  expect((await answered).status()).toBe(404);
  await expect(page.getByText(GONE)).toBeVisible();
  expect(apiCalls(requests)).toHaveLength(1);

  await page.route("**/api/share", (route) => route.fulfill({ status: 429, json: {} }));
  await page.reload();
  await expect(
    page.getByText("Ten link otwarto dziś zbyt wiele razy. Spróbuj jutro."),
  ).toBeVisible();
  await page.unroute("**/api/share");
  await page.route("**/api/share", (route) => route.abort());
  await page.reload();
  await expect(
    page.getByText("Nie udało się wczytać strony. Sprawdź internet i spróbuj ponownie."),
  ).toBeVisible();
  expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin);
});

test("at most ten links work at a time, and the panel says so", async ({ page, baseURL }) => {
  await projectsNotebook(page, baseURL!);
  const project = (await tabLink(page, "Badania").getAttribute("href"))!.slice(1);
  for (let i = 1; i <= 10; i++) {
    const res = await page.request.post("/api/share-links", {
      headers: { "x-account": "1" },
      data: { page: project, label: `Reader ${i}` },
    });
    expect(res.ok()).toBe(true);
  }
  const panel = await openLinks(page);
  await expect(panel.locator(".links:not(.off) li")).toHaveCount(10);
  await panel.getByRole("textbox", { name: "Dla kogo" }).fill("Promotor");
  await panel.getByRole("button", { name: "Utwórz link" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Naraz może działać najwyżej dziesięć linków. Najpierw wyłącz jeden z nich.",
  );
  await expect(panel.locator(".links:not(.off) li")).toHaveCount(10);

  await panel.getByRole("button", { name: "Wyłącz link dla: Reader 1", exact: true }).click();
  await panel.getByRole("button", { name: "Tak, wyłącz" }).click();
  await expect(panel.locator(".links.off li")).toHaveCount(1);
  await panel.getByRole("button", { name: "Utwórz link" }).click();
  await expect(panel.getByRole("status")).toHaveText(/^Link dla: Promotor\./);
  await expect(panel.locator(".links:not(.off) li")).toHaveCount(10);
});
