import { describe, expect, it } from "vitest";
import {
  amount,
  daysBetween,
  formatNumber,
  normalizeTime,
  parseDate,
  parseNumber,
  parseTime,
  roundTo,
} from "./values";

describe("parseNumber", () => {
  it.each([
    ["4", 4],
    ["4,5", 4.5],
    ["4.5", 4.5],
    [" 1 500 ", 1500],
    ["5.800", 5800],
    ["5.800,50", 5800.5],
    ["700+1500", 2200],
    ["700 + 1 500 + 300", 2500],
    ["10+4", 14],
    ["-20", -20],
    ["+50", 50],
    ["100-20", 80],
    ["2x", 2],
    ["x2", 2],
    ["5 h", 5],
    ["10km", 10],
    ["20 zł", 20],
    ["4:30", 4.5],
  ])("reads %j as %d", (text, expected) => {
    expect(parseNumber(text)).toBe(expected);
  });

  it.each(["", "  ", "×", "d", "abc", "1/2", "4:75", "1,2,3"])("returns null for %j", (text) => {
    expect(parseNumber(text)).toBeNull();
  });

  it("treats the comma as a thousands separator in English", () => {
    expect(parseNumber("5,800", "en")).toBe(5800);
    expect(parseNumber("2.5", "en")).toBe(2.5);
    expect(parseNumber("5,800")).toBe(5.8);
  });
});

describe("amount", () => {
  it("counts a mark as one and a number as itself", () => {
    expect(amount("×")).toBe(1);
    expect(amount("d")).toBe(1);
    expect(amount("2x")).toBe(2);
    expect(amount("")).toBeNull();
  });
});

describe("times", () => {
  it.each([
    ["13:30", 810],
    ["13.30", 810],
    ["1330", 810],
    ["930", 570],
    ["7", 420],
    ["0:05", 5],
    ["24", 1440],
  ])("reads %j", (text, minutes) => {
    expect(parseTime(text)).toBe(minutes);
  });

  it.each(["", "25", "12:60", "24:01", "13:3", "abc", "21:30/22"])("rejects %j", (text) => {
    expect(parseTime(text)).toBeNull();
  });

  it("tidies what was typed and keeps anything else", () => {
    expect(normalizeTime("1330")).toBe("13:30");
    expect(normalizeTime("7")).toBe("7:00");
    expect(normalizeTime("21:30/22")).toBe("21:30/22");
  });
});

describe("parseDate", () => {
  it.each([
    ["2027-01-04", { year: 2027, month: 1, day: 4 }],
    ["4.01.2027", { year: 2027, month: 1, day: 4 }],
    ["4.1.27", { year: 2027, month: 1, day: 4 }],
    ["4 I 2026", { year: 2026, month: 1, day: 4 }],
    ["26 XI", { year: 2030, month: 11, day: 26 }],
    ["4.01", { year: 2030, month: 1, day: 4 }],
  ])("reads %j", (text, expected) => {
    expect(parseDate(text, 2030)).toEqual(expected);
  });

  it.each(["", "31.02.2027", "4 XIII", "yesterday"])("rejects %j", (text) => {
    expect(parseDate(text, 2027)).toBeNull();
  });

  it("counts days between rounds", () => {
    expect(daysBetween(parseDate("4 I 2026", 0)!, parseDate("14 II 2026", 0)!)).toBe(41);
    expect(daysBetween(parseDate("20.12.2026", 0)!, parseDate("5.01.2027", 0)!)).toBe(16);
  });
});

describe("numbers on screen", () => {
  it("rounds to a step", () => {
    expect(roundTo(80 / 31, 0.5)).toBe(2.5);
    expect(roundTo(90 / 31, 0.5)).toBe(3);
    expect(roundTo(0.1 + 0.2, 0.1)).toBe(0.3);
  });

  it("formats the Polish way with a sign when asked", () => {
    const nbsp = "\u00a0";
    expect(formatNumber(3.5, "pl")).toBe("3,5");
    expect(formatNumber(5800, "pl")).toBe(`5${nbsp}800`);
    expect(formatNumber(-35, "pl", { sign: true })).toBe("-35");
    expect(formatNumber(5, "pl", { sign: true })).toBe("+5");
    expect(formatNumber(3.5, "en")).toBe("3.5");
  });
});
