import type { Lang } from "../core/dates";

const en = {
  loading: "Loading…",
  gone: "This link opens nothing. It may have been switched off.",
  busy: "This link was opened too many times today. Try again tomorrow.",
  failed: "The page could not be loaded. Check the connection and try again.",
  nothingYet: "Nothing here yet.",
  wholeJournal: "The whole journal",
  allEntries: (count: number) => `All entries (${count})`,
  allQuotes: (count: number) => `All quotes (${count})`,
  average: "avg",
  readOnly: "Read-only: the project as it is now.",
};

const pl: typeof en = {
  loading: "Wczytuję…",
  gone: "Ten link niczego nie otwiera. Może został wyłączony.",
  busy: "Ten link otwarto dziś zbyt wiele razy. Spróbuj jutro.",
  failed: "Nie udało się wczytać strony. Sprawdź internet i spróbuj ponownie.",
  nothingYet: "Nic tu jeszcze nie ma.",
  wholeJournal: "Cały dziennik",
  allEntries: (count: number) => `Wszystkie wpisy (${count})`,
  allQuotes: (count: number) => `Wszystkie cytaty (${count})`,
  average: "śr.",
  readOnly: "Tylko do czytania: projekt taki, jaki jest teraz.",
};

export type Words = typeof en;

export const WORDS: Record<Lang, Words> = { pl, en };

/** Before the project has come, the page speaks the browser's language. */
export const browserLang = (): Lang => (navigator.language.startsWith("pl") ? "pl" : "en");
