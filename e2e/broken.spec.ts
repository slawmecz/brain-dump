import { expect, test } from "@playwright/test";

test("an address that cannot be read opens the first tab", async ({ page }) => {
  await page.goto("/#%");
  const tabs = page.getByRole("navigation").getByRole("link");
  await expect(tabs.first()).toHaveAttribute("aria-current", "page");
});

test("a tab that cannot be drawn says so, and the other tabs still work", async ({ page }) => {
  // A days tab without its columns stands for any tab a view fails to draw.
  const layout = {
    v: 1,
    lang: "pl",
    fontSize: 20,
    pages: [
      { id: "bad", kind: "days", title: "Zła" },
      { id: "ok", kind: "list", title: "Lista", fields: [{ id: "a", label: "Rzecz" }] },
    ],
  };
  await page.route("**/api/sync", async (route) => {
    const response = await route.fetch();
    const reply = { ...(await response.json()), layout: { version: 999, data: layout } };
    await route.fulfill({ response, json: reply });
  });
  await page.goto("/");

  await expect(page.getByText("Tej zakładki nie da się pokazać.")).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "Lista" }).click();
  await expect(page.getByRole("columnheader", { name: "Rzecz" })).toBeVisible();
});
