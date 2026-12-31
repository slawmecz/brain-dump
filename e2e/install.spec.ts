import { expect, test, type Page } from "@playwright/test";
import { openApp, ownAccount, projectsNotebook } from "./helpers.ts";

const installButton = (page: Page) =>
  page.getByRole("button", { name: "Zainstaluj aplikację", exact: true });

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

/** The sign-in page, as on a device signed out of an account of this test alone. */
async function signInPage(page: Page, baseURL: string) {
  await ownAccount(page, baseURL);
  await page.request.post("/api/logout");
  await page.goto("/");
  await expect(page.locator("main.signin")).toBeVisible();
}

/** As in the app opened from its icon: the page is in a window of its own. */
async function asInstalled(page: Page) {
  await page.addInitScript(() => {
    const browser = window.matchMedia.bind(window);
    window.matchMedia = (query: string) =>
      query === "(display-mode: standalone)"
        ? ({
            matches: true,
            media: query,
            onchange: null,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
          } as unknown as MediaQueryList)
        : browser(query);
  });
}

/** What Chrome does when the app can be installed. Its window only marks the page here. */
async function offerInstall(page: Page) {
  await page.evaluate(() => {
    const prompt = async () => document.documentElement.setAttribute("data-installing", "");
    dispatchEvent(
      Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt }),
    );
  });
}

test("a notebook of tables has a button that installs the app while the browser offers it", async ({
  page,
  baseURL,
}) => {
  await ownAccount(page, baseURL!);
  await openApp(page);
  await expect(installButton(page)).toHaveCount(0);

  await offerInstall(page);
  await installButton(page).click();
  await expect(page.locator("html")).toHaveAttribute("data-installing", "");
  await expect(installButton(page)).toHaveCount(0);

  // Installed some other way, from the browser's menu.
  await offerInstall(page);
  await expect(installButton(page)).toBeVisible();
  await page.evaluate(() => dispatchEvent(new Event("appinstalled")));
  await expect(installButton(page)).toHaveCount(0);
});

test("the menu of a notebook of projects installs the app while the browser offers it", async ({
  page,
  baseURL,
}) => {
  await projectsNotebook(page, baseURL!);
  const menu = page.getByRole("button", { name: "Więcej", exact: true });
  // The menu opens once it has asked what it holds, a moment after the click.
  const items = page.getByRole("navigation").getByRole("listitem");
  await menu.click();
  await expect(items.first()).toBeVisible();
  await expect(installButton(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);

  await offerInstall(page);
  await menu.click();
  await installButton(page).click();
  await expect(page.locator("html")).toHaveAttribute("data-installing", "");
  await expect(items).toHaveCount(0);
  await menu.click();
  await expect(items.first()).toBeVisible();
  await expect(installButton(page)).toHaveCount(0);
});

test("the sign-in page has the button too, but not in the installed app", async ({
  page,
  baseURL,
}) => {
  await signInPage(page, baseURL!);
  await expect(installButton(page)).toHaveCount(0);
  await offerInstall(page);
  await installButton(page).click();
  await expect(page.locator("html")).toHaveAttribute("data-installing", "");
  await expect(installButton(page)).toHaveCount(0);

  await asInstalled(page);
  await page.reload();
  await expect(page.locator("main.signin")).toBeVisible();
  await offerInstall(page);
  await expect(page.locator("main.signin")).toBeVisible();
  await expect(installButton(page)).toHaveCount(0);
});

test.describe("on an iPhone", () => {
  test.use({ userAgent: IPHONE });

  test("the button shows the steps of the Share menu, as the browser has no window for it", async ({
    page,
    baseURL,
  }) => {
    const steps = page.getByText("Stuknij Udostępnij", { exact: false });
    await signInPage(page, baseURL!);
    await installButton(page).click();
    await expect(steps).toBeVisible();
    await expect(installButton(page)).toHaveAttribute("aria-pressed", "true");
    await installButton(page).click();
    await expect(steps).toHaveCount(0);

    // In a notebook, from its bar.
    await ownAccount(page, baseURL!);
    await openApp(page);
    await installButton(page).click();
    await expect(steps).toBeVisible();
  });

  test("the installed app has no such button", async ({ page, baseURL }) => {
    await asInstalled(page);
    await signInPage(page, baseURL!);
    await expect(page.locator("main.signin")).toBeVisible();
    await expect(installButton(page)).toHaveCount(0);
  });
});
