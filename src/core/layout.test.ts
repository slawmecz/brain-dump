import { describe, expect, it } from "vitest";
import { demoLayout } from "../../e2e/demo";
import { checkLayout, hiddenParts, starterLayout, type Layout, type PageOf } from "./layout";

const withPage = (page: object): unknown => ({ v: 1, lang: "pl", fontSize: 20, pages: [page] });

describe("layout checks", () => {
  it("accepts the starter and demo layouts", () => {
    expect(checkLayout(starterLayout("pl")).ok).toBe(true);
    expect(checkLayout(starterLayout("en")).ok).toBe(true);
    expect(checkLayout(demoLayout)).toEqual({ ok: true, layout: demoLayout });
  });

  it("rejects unknown keys, so typos do not pass silently", () => {
    const result = checkLayout(
      withPage({ id: "a", kind: "days", title: "A", fields: [], colour: "red" }),
    );
    expect(result.ok).toBe(false);
  });

  it("explains broken formulas and unknown columns", () => {
    const result = checkLayout(
      withPage({
        id: "work",
        kind: "days",
        title: "Praca",
        fields: [
          { id: "hours", label: "Godz.", type: "number" },
          { id: "plan", label: "Plan", formula: "5 * dzien" },
          { id: "bad", label: "Zły", formula: "hours +" },
        ],
      }),
    );
    expect(result).toEqual({
      ok: false,
      errors: [
        'page "work", column "plan": unknown name dzien',
        'page "work", column "bad": Unexpected end of formula',
      ],
    });
  });

  it("checks references between parts of a page", () => {
    const result = checkLayout({
      v: 1,
      lang: "pl",
      fontSize: 20,
      pages: [
        {
          id: "x",
          kind: "days",
          title: "X",
          fields: [{ id: "h", label: "H", bottom: [{ fn: "sum", vs: "h" }] }],
        },
        {
          id: "x",
          kind: "items",
          title: "Y",
          stats: [{ label: "S", fn: "sum", parts: [["nope"]] }],
        },
        { id: "z", kind: "list", title: "Z", fields: [], groupBy: "cat" },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        'page id "x" is used twice',
        'page "x", column "h": "vs" must name a computed column',
        'page "x": stat "S" names unknown group "nope"',
        'page "z": groupBy must name a column',
      ]);
    }
  });

  it("refuses lists far longer than a notebook needs, and a layout over 100,000 characters", () => {
    const ledger = (totals: number) => ({
      v: 1,
      lang: "en",
      fontSize: 20,
      pages: [
        {
          id: "money",
          kind: "ledger",
          title: "Money",
          fields: [{ id: "amount", label: "Amount", type: "number" }],
          totals: Array.from({ length: totals }, (_, i) => ({
            id: `t${i}`,
            label: `Total ${i}`,
            formula: "amount",
          })),
        },
      ],
    });
    expect(checkLayout(ledger(60)).ok).toBe(true);
    expect(checkLayout(ledger(1000)).ok).toBe(false);

    const big = {
      v: 1,
      lang: "en",
      fontSize: 20,
      pages: Array.from({ length: 60 }, (_, p) => ({
        id: `p${p}`,
        kind: "list",
        title: `Page ${p}`,
        note: "n".repeat(500),
        fields: Array.from({ length: 30 }, (_, f) => ({ id: `f${f}`, label: "l".repeat(60) })),
      })),
    };
    const result = checkLayout(big);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        expect.stringMatching(/^the layout takes \d+ characters, more than 100000$/),
      ]);
    }
  });

  it("names a page id used three times once", () => {
    const page = { id: "x", kind: "list", title: "X", fields: [] };
    const result = checkLayout({ v: 1, lang: "en", fontSize: 20, pages: [page, page, page] });
    expect(result.ok ? [] : result.errors).toEqual(['page id "x" is used twice']);
  });

  it("keeps fonts readable", () => {
    const tiny: Layout = { ...starterLayout("pl"), fontSize: 12 };
    expect(checkLayout(tiny).ok).toBe(false);
  });

  it("refuses a notebook without tabs", () => {
    expect(checkLayout({ ...starterLayout("pl"), pages: [] }).ok).toBe(false);
  });

  it("names the pages and columns a new layout would hide", () => {
    const before = starterLayout("pl");
    const [log, notes] = before.pages as [PageOf<"days">, PageOf<"list">];
    const after: Layout = {
      ...before,
      pages: [
        { ...log, fields: log.fields.filter((f) => f.id !== "note") },
        { ...notes, kind: "days", fields: notes.fields },
        { id: "new", kind: "items", title: "Nowa" },
      ],
    };
    expect(hiddenParts(before, after)).toEqual(["log/note", "notes"]);
    expect(hiddenParts(before, before)).toEqual([]);
    expect(hiddenParts(after, before)).toEqual(["notes", "new"]);
  });
});
