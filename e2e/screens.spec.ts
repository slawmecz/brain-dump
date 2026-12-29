import { expect, test, type Locator, type Page } from "@playwright/test";
import { demoNotebook } from "./demo.ts";
import {
  assistantButton,
  assistantPanel,
  closeAssistant,
  openApp,
  openAssistant,
  openTab,
  readPage,
  saveScreen,
  tabLink,
  type ShownText,
} from "./helpers.ts";

const { pages } = demoNotebook().layout;
const tabs = pages.map((page) => page.title);

const smallestFont = 16;
/** Red, green and blue of black text may each be up to this much above zero. */
const darkest = 0x22;

/** Channels of an opaque rgb() colour; other colours count as neither black nor white. */
const rgb = (color: string) => {
  const match = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(color);
  if (!match || (match[4] !== undefined && Number(match[4]) < 1)) return undefined;
  return match.slice(1, 4).map(Number);
};

const isBlack = (color: string) => {
  const channels = rgb(color);
  return !!channels && Math.max(...channels) <= darkest;
};

const isWhite = (color: string) => {
  const channels = rgb(color);
  return !!channels && Math.min(...channels) >= 0xff - darkest;
};

// The active tab, a pressed button and the chosen month are white on black on purpose.
const isClear = (text: ShownText) =>
  text.opacity === 1 && (isBlack(text.color) || (isWhite(text.color) && isBlack(text.background)));

/** Runs a check on the tab as it opens, then again with the assistant open. */
async function withAssistant(page: Page, check: (state: string) => Promise<void>) {
  await check("assistant closed");
  await openAssistant(page);
  await check("assistant open");
}

async function expectClickable(targets: Locator[]) {
  for (const target of targets) {
    await expect.soft(target).toBeInViewport({ ratio: 1 });
    await target.click({ trial: true, timeout: 2000 });
  }
}

for (const tab of pages) {
  test.describe(tab.title, () => {
    test.beforeEach(async ({ page }) => {
      await openApp(page, tab);
    });

    test("text is at least 16px", async ({ page }) => {
      await withAssistant(page, async (state) => {
        const { texts } = await readPage(page);
        const small = texts
          .filter((text) => text.fontSize < smallestFont)
          .map((t) => `${t.element}: ${t.fontSize}px`);
        expect.soft(small, state).toEqual([]);
      });
    });

    test("text is black and not faded", async ({ page }) => {
      await withAssistant(page, async (state) => {
        const { texts } = await readPage(page);
        const faded = texts
          .filter((text) => !isClear(text))
          .map((t) => `${t.element}: ${t.color} on ${t.background}, opacity ${t.opacity}`);
        expect.soft(faded, state).toEqual([]);
      });
    });

    test("the page does not scroll sideways", async ({ page }) => {
      await withAssistant(page, async (state) => {
        const { pageWidth, viewWidth } = await readPage(page);
        expect.soft(pageWidth, state).toBeLessThanOrEqual(viewWidth + 1);
      });
    });

    test("every tab and the assistant can be clicked", async ({ page }) => {
      const tabBar = [...tabs.map((title) => tabLink(page, title)), assistantButton(page)];
      await expectClickable(tabBar);

      await openAssistant(page);
      const panel = assistantPanel(page);
      const message = panel.getByRole("textbox", { name: "Twoja wiadomość" });
      await message.fill("Dzień dobry");
      const controls = [
        message,
        panel.getByRole("button", { name: "Wyślij" }),
        panel.getByRole("button", { name: "Zamknij" }),
      ];
      // Up to 700px wide the assistant covers the whole screen, tabs included.
      const coversTabs = page.viewportSize()!.width <= 700;
      await expectClickable(coversTabs ? controls : [...tabBar, ...controls]);
    });

    test("cell text is not cut off at the top or bottom", async ({ page }) => {
      await withAssistant(page, async (state) => {
        expect.soft((await readPage(page)).cutCells, state).toEqual([]);
      });
    });

    test("cell text fits the width of its cell", async ({ page }) => {
      await withAssistant(page, async (state) => {
        expect.soft((await readPage(page)).wideCells, state).toEqual([]);
      });
    });

    test("no row or column is half hidden under the frozen ones", async ({ page }) => {
      await withAssistant(page, async (state) => {
        const { halfHidden, todayHidden } = await readPage(page);
        expect.soft(halfHidden, state).toEqual([]);
        expect.soft(todayHidden, `today's row, ${state}`).toEqual([]);
      });
    });

    test("a table fits the screen or scrolls right below itself", async ({ page }) => {
      // With the assistant open a wide table can't fit, so only its scrollbar is checked then.
      expect.soft((await readPage(page)).cutTables).toEqual([]);
      await withAssistant(page, async (state) => {
        expect.soft((await readPage(page)).farScrollbars, state).toEqual([]);
      });
    });
  });
}

test("on the 31st nothing is half hidden either", async ({ page }) => {
  // Today's row is the last one then, right above the sums of the month.
  await page.clock.setFixedTime(new Date(new Date().getFullYear(), 11, 31, 12));
  await openApp(page);
  for (const tab of tabs) {
    await openTab(page, tab);
    await withAssistant(page, async (state) => {
      const { halfHidden, todayHidden } = await readPage(page);
      expect.soft(halfHidden, `${tab}, ${state}`).toEqual([]);
      expect.soft(todayHidden, `${tab}, today's row, ${state}`).toEqual([]);
    });
    await closeAssistant(page);
  }
});

test("every tab opens, with and without the assistant", async ({ page }) => {
  await openApp(page);
  for (const [i, tab] of tabs.entries()) {
    await openTab(page, tab);
    await saveScreen(page, `${i + 1} ${tab}`);
    await openAssistant(page);
    await saveScreen(page, `${i + 1} ${tab} z asystentem`);
    await closeAssistant(page);
  }
});
