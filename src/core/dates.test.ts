import { describe, expect, it } from "vitest";
import { addMonths, daysInMonth, easterSunday, isDayOff, polishHolidays, weekday } from "./dates";

describe("calendar", () => {
  it("knows month lengths", () => {
    expect(daysInMonth(2027, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2027, 12)).toBe(31);
  });

  it("counts weekdays from Sunday", () => {
    expect(weekday(2027, 1, 1)).toBe(5);
    expect(weekday(2027, 1, 3)).toBe(0);
  });

  it("moves across years", () => {
    expect(addMonths({ year: 2027, month: 1 }, -1)).toEqual({ year: 2026, month: 12 });
    expect(addMonths({ year: 2027, month: 11 }, 3)).toEqual({ year: 2028, month: 2 });
  });

  it.each([
    [2024, 3, 31],
    [2025, 4, 20],
    [2026, 4, 5],
    [2027, 3, 28],
    [2028, 4, 16],
  ])("finds Easter %i", (year, month, day) => {
    expect(easterSunday(year)).toEqual({ month, day });
  });

  it("has the Polish public holidays", () => {
    const h2027 = polishHolidays(2027);
    expect(h2027.size).toBe(14);
    expect(h2027.has("2027-03-29")).toBe(true); // Easter Monday
    expect(h2027.has("2027-05-27")).toBe(true); // Corpus Christi
    expect(h2027.has("2027-12-24")).toBe(true);
    expect(polishHolidays(2024).has("2024-12-24")).toBe(false);
  });

  it("shades Sundays and holidays", () => {
    expect(isDayOff(2027, 1, 3)).toBe(true);
    expect(isDayOff(2027, 1, 6)).toBe(true);
    expect(isDayOff(2027, 1, 4)).toBe(false);
  });
});
