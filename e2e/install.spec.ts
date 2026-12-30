import { expect, test, type Page } from "@playwright/test";
import { openApp, ownAccount, projectsNotebook } from "./helpers.ts";

const installButton = (page: Page) =>
  page.getByRole("button", { name: "Zainstaluj aplikację", exact: true });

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
