import type { Lang } from "../core/dates.ts";

/** The names of the files in a copy, in the language of the account. */
export const NAMES = {
  pl: {
    zip: "notatki",
    readme: "CZYTAJ.txt",
    workbook: "notatki.xlsx",
    folder: "tabele",
    hidden: "ukryte",
    history: "historia.csv",
    days: "dni",
    tab: "zakladka",
  },
  en: {
    zip: "notes",
    readme: "README.txt",
    workbook: "notes.xlsx",
    folder: "tables",
    hidden: "hidden",
    history: "history.csv",
    days: "days",
    tab: "tab",
  },
} satisfies Record<Lang, Record<string, string>>;

export type Names = (typeof NAMES)[Lang];

/** The account's language, also when its layout can't be read; English when there is none. */
export const langOf = (layout: unknown): Lang =>
  (layout as { lang?: unknown } | null)?.lang === "pl" ? "pl" : "en";
