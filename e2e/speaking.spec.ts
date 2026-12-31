import { expect, test, type Page } from "@playwright/test";
import { assistantButton, assistantPanel, openApp, ownAccount } from "./helpers.ts";

interface Speech {
  rounds(): number;
  say(text: string): void;
  pause(): void;
  ask(): void;
  allow(): void;
}

/** Stands in for Chrome's speech recognition: the test says what is heard, and when. */
async function fakeSpeech(page: Page) {
  await page.addInitScript(() => {
    type Handler = ((event: unknown) => void) | null;
    const rounds: Recognition[] = [];
    let allowed = true;
    const heard = (text: string) => ({ results: [[{ transcript: text }]] });
    class Recognition {
      lang = "";
      interimResults = false;
      onresult: Handler = null;
      onerror: Handler = null;
      onaudiostart: Handler = null;
      onend: Handler = null;
      said = "";
      start() {
        rounds.push(this);
        if (allowed) setTimeout(() => this.onaudiostart?.(null), 0);
      }
      // Like Chrome, the last words come once more after a stop, and then the end.
      stop() {
        setTimeout(() => {
          if (this.said) this.onresult?.(heard(this.said));
          this.onend?.(null);
        }, 0);
      }
    }
    const speech: Speech = {
      rounds: () => rounds.length,
      say: (text) => {
        const round = rounds.at(-1);
        if (!round) return;
        round.said = text;
        round.onresult?.(heard(text));
      },
      // What Chrome does at the first pause in speaking.
      pause: () => rounds.at(-1)?.onend?.(null),
      // The first time, Chrome asks whether the page may use the microphone.
      ask: () => {
        allowed = false;
      },
      allow: () => {
        allowed = true;
        rounds.at(-1)?.onaudiostart?.(null);
      },
    };
    Object.assign(window, { webkitSpeechRecognition: Recognition, speech });
  });
}

const speech = (page: Page) => ({
  rounds: () => page.evaluate(() => (window as unknown as { speech: Speech }).speech.rounds()),
  say: (text: string) =>
    page.evaluate((said) => (window as unknown as { speech: Speech }).speech.say(said), text),
  pause: () => page.evaluate(() => (window as unknown as { speech: Speech }).speech.pause()),
  ask: () => page.evaluate(() => (window as unknown as { speech: Speech }).speech.ask()),
  allow: () => page.evaluate(() => (window as unknown as { speech: Speech }).speech.allow()),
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
  const { box, mic } = await openAssistant(page, baseURL!);
  const heard = speech(page);
  await mic.click();
  await heard.say("Dodaj");
  await mic.click();
  await expect(mic).toHaveText("Mów");
  await expect(box).toHaveValue("Dodaj");
  await page.clock.fastForward(10_000);
  expect(await heard.rounds()).toBe(1);
});

test("listening waits while Chrome asks to use the microphone", async ({ page, baseURL }) => {
  const { box, mic } = await openAssistant(page, baseURL!);
  const heard = speech(page);
  await heard.ask();
  await mic.click();
  await page.clock.fastForward(20_000);
  await expect(mic).toHaveText("Słucham… (kliknij, gdy skończysz)");

  await heard.allow();
  await heard.say("Dodaj kolumnę Ciśnienie");
  await expect(box).toHaveValue("Dodaj kolumnę Ciśnienie");
  await page.clock.fastForward(8000);
  await expect(mic).toHaveText("Mów");
  await expect(box).toHaveValue("Dodaj kolumnę Ciśnienie");
});

test("listening ends when the microphone never came on, instead of starting again", async ({
  page,
  baseURL,
}) => {
  const { mic } = await openAssistant(page, baseURL!);
  const heard = speech(page);
  await heard.ask();
  await mic.click();
  // A browser that ends listening without ever turning the microphone on.
  await heard.pause();
  await expect(mic).toHaveText("Mów");
  expect(await heard.rounds()).toBe(1);
});

test("words heard after sending don't come back into the box", async ({ page, baseURL }) => {
  const { box, mic } = await openAssistant(page, baseURL!);
  const heard = speech(page);
  await mic.click();
  await heard.say("Co umiesz zrobić");
  await box.press("Enter");

  const panel = assistantPanel(page);
  await expect(panel.getByText("W wersji pokazowej umiem")).toBeVisible();
  await expect(mic).toHaveText("Mów");
  await expect(box).toHaveValue("");
  await box.press("Enter");
  await expect(panel.getByText("Co umiesz zrobić")).toHaveCount(1);
});
