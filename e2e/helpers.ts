import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { unpack } from "../src/export/test-helpers";

export const tabLink = (page: Page, title: string) =>
  page.getByRole("navigation").getByRole("link", { name: title, exact: true });

/**
 * A phone's window (the 390 and 360 pixel wide ones), judged by its width as the app judges it:
 * Firefox has no phone mode in Playwright (isMobile).
 */
export const onPhone = (page: Page) => page.viewportSize()!.width <= 600;

export const assistantButton = (page: Page) =>
  page.getByRole("button", { name: "Asystent", exact: true });

export const assistantPanel = (page: Page) => page.getByRole("complementary", { name: "Asystent" });

/** A demo account for this test alone, so tests that run at the same time don't meet. */
export async function ownAccount(page: Page, baseURL: string) {
  await page.context().addCookies([{ name: "demo", value: randomUUID(), url: baseURL }]);
}

/** A notebook of projects of this test alone, made the way a new account makes it. */
/**
 * A box of a Sport journal's day, named as the app names it: "Bieg 29.12.2026". A day shows only
 * the boxes that hold something, so an empty one is added first: "+", then the column's button
 * (today's line has those buttons out already).
 */
export async function sportBox(page: Page, name: string) {
  const date = name.slice(name.lastIndexOf(" ") + 1);
  const box = page.getByRole("textbox", { name, exact: true });
  const add = page.getByRole("button", { name: `Dodaj: ${name}`, exact: true });
  const more = page.getByRole("button", { name: `Dodaj do dnia ${date}`, exact: true });
  // The day is drawn with one of them.
  await expect(box.or(add).or(more).first()).toBeVisible();
  if (await box.count()) return box;
  if (!(await add.count())) await more.click();
  await add.click();
  await expect(box).toBeFocused();
  return box;
}

/** Types in a box of a Sport journal's day, adding the box first when the day has none. */
export async function fillSport(page: Page, name: string, value: string) {
  await (await sportBox(page, name)).fill(value);
}

/** Opens the desk's form for a new project: one button until then. */
export async function openNewProject(page: Page) {
  const button = page.getByRole("button", { name: "Nowy projekt", exact: true });
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
}

export async function projectsNotebook(page: Page, baseURL: string, template = "Badania") {
  await page.context().addCookies([{ name: "demo", value: `new-${randomUUID()}`, url: baseURL }]);
  await page.goto("/");
  await page.getByRole("button", { name: new RegExp(`^${template}`) }).click();
  await expect(tabLink(page, "Biurko")).toHaveAttribute("aria-current", "page");
  await settled(page);
}

/** Clicks the button and unpacks the file the app gives the browser to save. */
export async function saveCopy(page: Page, button: Locator) {
  const downloading = page.waitForEvent("download");
  await button.click();
  const download = await downloading;
  const files = unpack(readFileSync(await download.path())).files;
  const text = (name: string) => String(files.get(name)).replace(/^\uFEFF/, "");
  return { name: download.suggestedFilename(), files, text, notes: JSON.parse(text("notes.json")) };
}

/** Waits until the app has sent the value to the server and the server has stored it. */
export function sentToServer(page: Page, value: string) {
  return page.waitForResponse((response) => {
    if (!response.url().endsWith("/api/sync")) return false;
    const { cells } = response.request().postDataJSON() as { cells: { value: string }[] };
    return cells.some((cell) => cell.value === value);
  });
}

/** Opens the app as the signed-in demo user, on the given tab or on the first one. */
export async function openApp(page: Page, tab?: { id: string; title: string }) {
  await page.goto(tab ? `/#${tab.id}` : "/");
  const shown = tab ? tabLink(page, tab.title) : page.getByRole("navigation").getByRole("link");
  await expect(shown.first()).toHaveAttribute("aria-current", "page");
  await settled(page);
}

export async function openTab(page: Page, title: string) {
  const link = tabLink(page, title);
  await link.click();
  await expect(link).toHaveAttribute("aria-current", "page");
  await settled(page);
}

export async function openAssistant(page: Page) {
  await assistantButton(page).click();
  await expect(assistantPanel(page)).toBeVisible();
  await settled(page);
}

export async function closeAssistant(page: Page) {
  await assistantPanel(page).getByRole("button", { name: "Zamknij" }).click();
  await expect(assistantPanel(page)).toBeHidden();
  await settled(page);
}

/** Waits until the page has been laid out and drawn again (the planner fits its months then). */
export async function settled(page: Page) {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

/** Saves the screen into test-results/screens/<size>/ for a person to look at. */
export async function saveScreen(page: Page, name: string) {
  const { project } = test.info();
  const file = path.join(project.outputDir, "screens", project.name, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
}

export interface ShownText {
  /** The element as a person would find it: its tag and its text or label. */
  element: string;
  fontSize: number;
  color: string;
  /** The first background colour behind the text. */
  background: string;
  /** Of the element and all its parents together. */
  opacity: number;
}

export interface PageFacts {
  pageWidth: number;
  viewWidth: number;
  /** Every element that shows text, and every field one can type into. */
  texts: ShownText[];
  /** Cells whose text is cut off at the top or the bottom. */
  cutCells: string[];
  /** Cells whose text is wider than the cell. */
  wideCells: string[];
  /** Cells partly under the frozen first column or under the sticky header. */
  halfHidden: string[];
  /** Today's row, when it is not in full view between the header and the footer. */
  todayHidden: string[];
  /** Tables cut by the edge of their scroll box although they are no wider than the window. */
  cutTables: string[];
  /** Sideways scrollbars with empty space between them and the end of what they scroll. */
  farScrollbars: string[];
}

export const readPage = (page: Page): Promise<PageFacts> => page.evaluate(inspect);

// Runs in the browser, so everything it uses is defined inside.
function inspect(): PageFacts {
  const label = (el: Element) => {
    const text = el.getAttribute("aria-label") ?? el.textContent ?? "";
    return `${el.localName} "${text.trim().slice(0, 40)}"`;
  };
  const px = (n: number) => `${Math.round(n)}px`;
  const visible = (el: Element) => el.checkVisibility({ visibilityProperty: true });
  const opacity = (el: Element | null): number =>
    el ? Number(getComputedStyle(el).opacity) * opacity(el.parentElement) : 1;
  const background = (el: Element | null): string => {
    for (; el; el = el.parentElement) {
      const color = getComputedStyle(el).backgroundColor;
      if (color !== "rgba(0, 0, 0, 0)") return color;
    }
    return "rgb(255, 255, 255)";
  };
  const lines = (node: Text) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  };
  const textsIn = (root: Node) => {
    const found: Text[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      if (text.data.trim() && lines(text).length && visible(text.parentElement!)) found.push(text);
    }
    return found;
  };

  const shown = new Set<Element>(textsIn(document.body).map((text) => text.parentElement!));
  for (const field of document.querySelectorAll("input, textarea")) {
    if (visible(field)) shown.add(field);
  }
  const texts = [...shown].map((el) => {
    const style = getComputedStyle(el);
    return {
      element: label(el),
      fontSize: parseFloat(style.fontSize),
      color: style.color,
      background: background(el),
      opacity: opacity(el),
    };
  });

  // How high a line of a font is, from the top of "Ż" to the bottom of "g".
  const probe = document.createElement("span");
  probe.style.cssText = "position: absolute; white-space: nowrap; line-height: normal";
  probe.textContent = "Żg";
  document.body.append(probe);
  const heights = new Map<string, number>();
  const lineHeight = ({ fontFamily, fontSize, fontWeight }: CSSStyleDeclaration) => {
    const font = `${fontWeight} ${fontSize} ${fontFamily}`;
    if (!heights.has(font)) {
      Object.assign(probe.style, { fontFamily, fontSize, fontWeight });
      heights.set(font, probe.getBoundingClientRect().height);
    }
    return heights.get(font)!;
  };

  const cutCells: string[] = [];
  const wideCells: string[] = [];
  for (const cell of document.querySelectorAll("td, th")) {
    if (!visible(cell)) continue;
    for (const field of cell.querySelectorAll("input, textarea")) {
      const needs = Math.max(lineHeight(getComputedStyle(field)), field.scrollHeight);
      if (needs > field.clientHeight + 1) {
        cutCells.push(`${label(field)}: needs ${px(needs)}, has ${px(field.clientHeight)}`);
      }
      if (field.scrollWidth > field.clientWidth + 1) {
        const sizes = `text ${px(field.scrollWidth)} wide, field ${px(field.clientWidth)}`;
        wideCells.push(`${label(field)}: ${sizes}`);
      }
    }
    const box = cell.getBoundingClientRect();
    for (const text of textsIn(cell)) {
      for (const line of lines(text)) {
        if (line.top < box.top - 1 || line.bottom > box.bottom + 1) {
          cutCells.push(`${label(cell)}: text ${px(line.height)} high, cell ${px(box.height)}`);
        }
        if (line.left < box.left - 1 || line.right > box.right + 1) {
          wideCells.push(`${label(cell)}: text ${px(line.width)} wide, cell ${px(box.width)}`);
        }
      }
    }
  }
  probe.remove();

  const tableName = (table: Element) => `table.${[...table.classList].join(".")}`;
  // An empty-looking cell is named by the field in it.
  const cellName = (cell: Element) => label(cell.querySelector("input, textarea") ?? cell);
  const isSticky = (el: Element | null): el is Element =>
    !!el && getComputedStyle(el).position === "sticky";
  const scrollBox = (el: Element) => {
    for (let box = el.parentElement; box; box = box.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(box);
      if (/auto|scroll/.test(overflowX + overflowY)) return box;
    }
    return document.documentElement;
  };
  /** The part of a scroll box that shows its content, without the scrollbars. */
  const shownArea = (box: Element) => {
    const { left, top } = box.getBoundingClientRect();
    return {
      left: left + box.clientLeft,
      top: top + box.clientTop,
      right: left + box.clientLeft + box.clientWidth,
      bottom: top + box.clientTop + box.clientHeight,
    };
  };

  const halfHidden: string[] = [];
  const todayHidden: string[] = [];
  const cutTables: string[] = [];
  const boxes = new Set<Element>();
  for (const table of document.querySelectorAll("table")) {
    if (!visible(table)) continue;
    const box = scrollBox(table);
    const area = shownArea(box);
    boxes.add(box);
    const head = isSticky(table.tHead) ? table.tHead.getBoundingClientRect() : null;
    const foot = isSticky(table.tFoot) ? table.tFoot.getBoundingClientRect() : null;
    const cells = [...table.querySelectorAll("th, td")];
    const frozen = cells
      .filter(isSticky)
      .map((cell) => ({ cell, rect: cell.getBoundingClientRect() }));

    for (const cell of cells) {
      const rect = cell.getBoundingClientRect();
      const inBody = !table.tHead?.contains(cell) && !table.tFoot?.contains(cell);
      if (head && inBody && rect.top < head.bottom - 1 && rect.bottom > head.bottom + 1) {
        halfHidden.push(`${cellName(cell)}: ${px(head.bottom - rect.top)} under the header`);
      }
      if (frozen.some((f) => f.cell === cell)) continue;
      // Only the frozen first cell of the same row: rows going under the sticky sums at the
      // bottom while scrolling is how the table scrolls, not a half hidden column.
      const over = frozen.find(
        (f) =>
          f.cell.parentElement === cell.parentElement &&
          f.rect.top < rect.bottom - 1 &&
          f.rect.bottom > rect.top + 1 &&
          rect.left < f.rect.right - 1 &&
          rect.right > f.rect.right + 1,
      );
      if (over) {
        const part = `${px(over.rect.right - rect.left)} of ${px(rect.width)}`;
        halfHidden.push(`${cellName(cell)}: ${part} under ${cellName(over.cell)}`);
      }
    }

    const today = [...table.querySelectorAll("tbody tr")].find((row) =>
      row.querySelector(".today"),
    );
    if (today) {
      const row = today.getBoundingClientRect();
      const top = Math.max(area.top, head?.bottom ?? area.top);
      const bottom = Math.min(area.bottom, foot?.top ?? area.bottom);
      if (row.top < top - 1 || row.bottom > bottom + 1) {
        const where = `${px(row.top)}-${px(row.bottom)}, free ${px(top)}-${px(bottom)}`;
        todayHidden.push(`${label(today)}: ${where}`);
      }
    }

    // The month's own fields of a monthly list are a few numbers: they fit even a phone.
    const whole = table.getBoundingClientRect();
    const fits = whole.width <= innerWidth || table.matches(".monthfields");
    if (fits && (whole.left < area.left - 1 || whole.right > area.right + 1)) {
      const shown = Math.min(whole.right, area.right) - Math.max(whole.left, area.left);
      cutTables.push(`${tableName(table)}: ${px(shown)} of ${px(whole.width)} shown`);
    }
  }

  const farScrollbars: string[] = [];
  for (const box of boxes) {
    if (box.scrollWidth <= box.clientWidth + 1) continue;
    const end = Math.max(
      ...[...box.children].map((child) => {
        const margin = parseFloat(getComputedStyle(child).marginBottom);
        return child.getBoundingClientRect().bottom + margin;
      }),
    );
    const gap = shownArea(box).bottom - parseFloat(getComputedStyle(box).paddingBottom) - end;
    if (gap > 1) {
      const table = box.querySelector("table");
      const name = table ? tableName(table) : box.localName;
      farScrollbars.push(`${name}: ${px(gap)} of empty space above its sideways scrollbar`);
    }
  }

  return {
    pageWidth: document.scrollingElement!.scrollWidth,
    viewWidth: innerWidth,
    texts,
    cutCells,
    wideCells,
    halfHidden,
    todayHidden,
    cutTables,
    farScrollbars,
  };
}
