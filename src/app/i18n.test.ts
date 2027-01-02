import { describe, expect, it } from "vitest";
import { startingTemplates } from "../core/starters";
import { dayOff } from "../core/training";
import { STRINGS } from "./i18n";

describe("texts", () => {
  it("say what a change hid: a tab, a column, a section or a journal's column", () => {
    const { pl, en } = STRINGS;
    expect(pl.hiddenNotes({ page: "Dziennik", notes: 3 })).toBe(
      "Ukryto zakładkę »Dziennik« (liczba wpisów: 3). Wpisy zostają zapisane i wrócą, gdy cofniesz tę zmianę.",
    );
    expect(pl.hiddenNotes({ page: "Dziennik", column: "Notatka", notes: 1 })).toMatch(
      /^Ukryto kolumnę »Notatka« w zakładce »Dziennik« \(liczba wpisów: 1\)/,
    );
    expect(pl.hiddenNotes({ page: "Praca", section: "Wyniki", notes: 2 })).toMatch(
      /^Ukryto sekcję »Wyniki« w projekcie »Praca« /,
    );
    expect(
      pl.hiddenNotes({ page: "Praca", section: "Dziennik", column: "Godz.", notes: 2 }),
    ).toMatch(/^Ukryto kolumnę »Godz\.« w sekcji »Dziennik« /);
    expect(en.hiddenNotes({ page: "Log", notes: 1 })).toBe(
      "The tab »Log« is hidden now (1 entry). Nothing was deleted: the entries come back when you undo this change.",
    );
    expect(en.hiddenNotes({ page: "Work", section: "Findings", notes: 2 })).toMatch(
      /^The section »Findings« of »Work« is hidden now \(2 entries\)/,
    );
    expect(en.hiddenNotes({ page: "Work", section: "Log", column: "Hours", notes: 2 })).toMatch(
      /^The column »Hours« in »Log« is hidden now/,
    );
  });

  it("name and describe every choice of a new notebook's first screen", () => {
    for (const lang of ["pl", "en"] as const) {
      const choices = ["paper", ...startingTemplates(lang).map((template) => template.id)];
      for (const id of choices) {
        expect(STRINGS[lang].choices[id]?.filter(Boolean)).toHaveLength(2);
      }
    }
  });

  it("say why Clockify was not connected or read, whatever the server answered", () => {
    const answers = ["refused", "tries", "unavailable", "busy", "failed", "full", "many"];
    for (const lang of ["pl", "en"] as const) {
      for (const answer of answers) expect(STRINGS[lang].clockifyProblem[answer]).toBeTruthy();
    }
  });

  it("write as Rest a word the Sport summary reads as a day off", () => {
    expect(dayOff(STRINGS.pl.rest)).toBe(true);
    expect(dayOff(STRINGS.en.rest)).toBe(true);
  });
});
