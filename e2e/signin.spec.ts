import { expect, test } from "@playwright/test";
import { ownAccount } from "./helpers.ts";

test("a sign-in page that could not get ready has a button to try again", async ({
  page,
  baseURL,
}) => {
  await ownAccount(page, baseURL!);
  await page.request.post("/api/logout");
  await page.route("**/api/me", (route) => route.abort());
  await page.goto("/");
  const signIn = page.locator("main.signin");
  await expect(signIn).toContainText("Brak internetu");
  const again = signIn.getByRole("button", { name: "Spróbuj jeszcze raz", exact: true });

  await page.unroute("**/api/me");
  await page.evaluate(() => Object.assign(window, { before: true }));
  await again.click();
  await expect.poll(() => page.evaluate(() => "before" in window)).toBe(false);
  // The demo server names no Google client, so Google's button cannot be drawn here either.
  await expect(signIn).toContainText("Logowanie się nie udało.");
  await expect(again).toBeVisible();
});
