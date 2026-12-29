import { expect, test } from "@playwright/test";
import { demoNotebook } from "./demo.ts";
import { openApp } from "./helpers.ts";

/** An old laptop: Chrome runs the page this many times slower than the test computer. */
const slowdown = 4;
/** Generous, so that only a real slowdown fails, not a busy test computer. */
const limit = 3000;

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

test(`tabs are ready within ${limit} ms on a ${slowdown}x slower computer`, async ({ page }) => {
  const tabs = demoNotebook().layout.pages;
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
});
