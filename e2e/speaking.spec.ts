import { expect, test, type Page } from "@playwright/test";
import { assistantButton, assistantPanel, openApp, ownAccount } from "./helpers.ts";

interface Speech {
  rounds(): number;
  say(text: string): void;
  pause(): void;
}

/** Stands in for Chrome's speech recognition: the test says what is heard, and when. */
async function fakeSpeech(page: Page) {
  await page.addInitScript(() => {
    type Handler = ((event: unknown) => void) | null;
    const rounds: Recognition[] = [];
    class Recognition {
      lang = "";
      interimResults = false;
      onresult: Handler = null;
      onerror: Handler = null;
      onend: Handler = null;
      start() {
        rounds.push(this);
      }
      stop() {
        setTimeout(() => this.onend?.(null), 0);
      }
    }
    const speech: Speech = {
      rounds: () => rounds.length,
      say: (text) => rounds.at(-1)?.onresult?.({ results: [[{ transcript: text }]] }),
      // What Chrome does at the first pause in speaking.
      pause: () => rounds.at(-1)?.onend?.(null),
    };
    Object.assign(window, { webkitSpeechRecognition: Recognition, speech });
  });
}

const speech = (page: Page) => ({
  rounds: () => page.evaluate(() => (window as unknown as { speech: Speech }).speech.rounds()),
  say: (text: string) =>
    page.evaluate((said) => (window as unknown as { speech: Speech }).speech.say(said), text),
  pause: () => page.evaluate(() => (window as unknown as { speech: Speech }).speech.pause()),
});

async function openAssistant(page: Page, baseURL: string) {
  await fakeSpeech(page);
  await page.clock.install();
  await ownAccount(page, baseURL);
  await openApp(page);
  await assistantButton(page).click();
  const panel = assistantPanel(page);
  return {
    box: panel.locator("textarea"),
    mic: panel.getByRole("button", { name: /^(Mów|Słucham)/ }),
  };
}

test("listening goes on through a pause to think, and stops after a long one", async ({
  page,
  baseURL,
}) => {
  const { box, mic } = await openAssistant(page, baseURL!);
  const heard = speech(page);
  await mic.click();
  await expect(mic).toHaveText("Słucham… (kliknij, gdy skończysz)");

  await heard.say("Dodaj w zakładce Waga");
  await heard.pause();
  await expect.poll(heard.rounds).toBe(2);
  await page.clock.fastForward(5000);
  await expect(mic).toHaveText("Słucham… (kliknij, gdy skończysz)");
  await heard.say("kolumnę Ciśnienie");
  await expect(box).toHaveValue("Dodaj w zakładce Waga kolumnę Ciśnienie");

  await page.clock.fastForward(8000);
  await expect(mic).toHaveText("Mów");
  await expect(box).toHaveValue("Dodaj w zakładce Waga kolumnę Ciśnienie");
  expect(await heard.rounds()).toBe(2);
});

test("listening stops at a click, and then for good", async ({ page, baseURL }) => {
  const { mic } = await openAssistant(page, baseURL!);
  const heard = speech(page);
  await mic.click();
  await heard.say("Dodaj");
  await mic.click();
  await expect(mic).toHaveText("Mów");
  await page.clock.fastForward(10_000);
  expect(await heard.rounds()).toBe(1);
});
