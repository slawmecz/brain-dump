import { describe, expect, it } from "vitest";
import { FormulaError, evaluate, formulaNames, parseFormula } from "./formula";

const run = (src: string, vars: Record<string, number | null> = {}) =>
  evaluate(parseFormula(src), (name) => vars[name] ?? null);

describe("formulas", () => {
  it("does arithmetic with the usual precedence", () => {
    expect(run("5 * day", { day: 8 })).toBe(40);
    expect(run("p - k", { p: 5800, k: 1250 })).toBe(4550);
    expect(run("litry / km * 100", { litry: 42, km: 600 })).toBeCloseTo(7);
    expect(run("-(2 + 3) * 2")).toBe(-10);
    expect(run("1,5 + 1")).toBe(2.5);
  });

  it("has a few functions", () => {
    expect(run("round(80 / 31, 0.5)")).toBe(2.5);
    expect(run("round(2.4)")).toBe(2);
    expect(run("max(1, 7, 3)")).toBe(7);
    expect(run("abs(0 - 4)")).toBe(4);
  });

  it("stays empty when an input is empty or the result is not a number", () => {
    expect(run("p - k", { p: 5800 })).toBeNull();
    expect(run("a / b", { a: 1, b: 0 })).toBeNull();
  });

  it("lists the names it uses", () => {
    expect(formulaNames(parseFormula("round(a / b, 0.5) + c"))).toEqual(["a", "b", "c"]);
  });

  it.each(["", "2 +", "(1", "foo(1)", "a b", "1 = 2", "drop table"])("rejects %j", (src) => {
    expect(() => parseFormula(src)).toThrow(FormulaError);
  });

  it("knows no function by a name that every object has", () => {
    for (const src of ["__proto__(1)", "constructor(1)", "toString(1)"]) {
      expect(() => parseFormula(src)).toThrow(FormulaError);
    }
  });
});
