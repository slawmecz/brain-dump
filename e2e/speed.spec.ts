import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { Page as Tab } from "../src/core/layout";
import { demoNotebook, demoProjects } from "./demo.ts";
import { openApp, tabLink } from "./helpers.ts";

/** An old laptop: Chrome runs the page this many times slower than the test computer. */
const slowdown = 4;
/** Generous, so that only a real slowdown fails, not a busy test computer. */
const limit = 3000;

test.skip(({ browserName }) => browserName !== "chromium", "The slowdown is Chrome's own.");

/** Clicks a tab; resolves with the time until it was drawn and stopped changing, in ms. */
function clickTab(title: string): Promise<number> {
  return new Promise((done) => {
    const links = document.querySelectorAll<HTMLAnchorElement>("nav a");
    const link = [...links].find((a) => a.textContent === title)!;
    let changed = performance.now();
    const observer = new MutationObserver(() => (changed = performance.now()));
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    const frames: number[] = [];
    const start = performance.now();
    link.click();
    const frame = () => {
      const now = performance.now();
      frames.push(now);
      if (link.getAttribute("aria-current") !== "page" || now - changed < 300) {
        requestAnimationFrame(frame);
        return;
      }
      observer.disconnect();
      // The first frame after the last change draws it; the next one starts once it is drawn.
      done(frames.filter((time) => time > changed)[1] - start);
    };
    requestAnimationFrame(frame);
  });
}

/** Opens the last tab, then clicks every tab twice on a slowed down computer. */
async function visitTabs(page: Page, tabs: Tab[]) {
  // Opened on the last tab, so that clicking the others draws each of them for the first time.
  await openApp(page, tabs.at(-1));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: slowdown });

  for (const visit of ["first visit", "second visit"]) {
    for (const tab of tabs) {
      const ms = Math.round(await page.evaluate(clickTab, tab.title));
      const name = `${tab.title}, ${visit}`;
      test.info().annotations.push({ type: name, description: `${ms} ms` });
      expect.soft(ms, name).toBeLessThan(limit);
    }
  }
}

test(`tabs are ready within ${limit} ms on a ${slowdown}x slower computer`, async ({ page }) => {
  await visitTabs(page, demoNotebook().layout.pages);
});

test(`a notebook of projects used for a year is as quick`, async ({ page, baseURL }) => {
  await page
    .context()
    .addCookies([{ name: "demo", value: `projects-${randomUUID()}`, url: baseURL! }]);
  await visitTabs(page, demoProjects().layout.pages);
  // It was the year of notes that was drawn.
  await tabLink(page, "Biurko").click();
  await expect(page.getByRole("heading", { level: 2, name: /^Do zrobienia/ })).toHaveText(
    "Do zrobienia 24",
  );
  // A year of tasks ticked off, under their shut heading.
  await expect(page.locator(".done-tasks summary")).toHaveText("Zrobione 125");
  await expect(page.locator(".tasks .done-text")).toHaveCount(0);
});
