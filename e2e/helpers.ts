import { randomUUID } from "node:crypto";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

export const tabLink = (page: Page, title: string) =>
  page.getByRole("navigation").getByRole("link", { name: title, exact: true });

export const assistantButton = (page: Page) =>
  page.getByRole("button", { name: "Asystent", exact: true });

export const assistantPanel = (page: Page) => page.getByRole("complementary", { name: "Asystent" });

/** A demo account for this test alone, so tests that run at the same time don't meet. */
export async function ownAccount(page: Page, baseURL: string) {
  await page.context().addCookies([{ name: "demo", value: randomUUID(), url: baseURL }]);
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

  return {
    pageWidth: document.scrollingElement!.scrollWidth,
    viewWidth: innerWidth,
    texts,
    cutCells,
    wideCells,
  };
}
