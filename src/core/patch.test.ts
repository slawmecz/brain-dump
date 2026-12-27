import { describe, expect, it } from "vitest";
import { applyPatch, PatchError } from "./patch";

const doc = () => ({
  fontSize: 20,
  pages: [
    { id: "log", title: "Log", fields: [{ id: "a" }, { id: "b" }] },
    { id: "sport", title: "Sport" },
  ],
});

describe("applyPatch", () => {
  it("adds, replaces and removes values in objects and lists", () => {
    const out = applyPatch(doc(), [
      { op: "replace", path: "/fontSize", value: 24 },
      { op: "add", path: "/pages/0/fields/-", value: { id: "c" } },
      { op: "add", path: "/pages/0/fields/0", value: { id: "first" } },
      { op: "remove", path: "/pages/1" },
      { op: "add", path: "/pages/0/note", value: "Hours" },
    ]);
    expect(out).toEqual({
      fontSize: 24,
      pages: [
        {
          id: "log",
          title: "Log",
          note: "Hours",
          fields: [{ id: "first" }, { id: "a" }, { id: "b" }, { id: "c" }],
        },
      ],
    });
  });

  it("moves a page to another place", () => {
    const out = applyPatch(doc(), [{ op: "move", from: "/pages/1", path: "/pages/0" }]);
    expect(out.pages.map((p) => p.id)).toEqual(["sport", "log"]);
  });

  it("leaves the original untouched", () => {
    const original = doc();
    applyPatch(original, [{ op: "replace", path: "/pages/0/title", value: "Other" }]);
    expect(original).toEqual(doc());
  });

  it("refuses paths that lead nowhere", () => {
    const bad = [
      { op: "replace", path: "/pages/5/title", value: "x" },
      { op: "remove", path: "/pages/0/missing" },
      { op: "add", path: "/pages/x", value: {} },
      { op: "add", path: "pages/0", value: {} },
      { op: "replace", path: "", value: {} },
      { op: "add", path: "/fontSize/deeper", value: 1 },
    ] as const;
    for (const op of bad) expect(() => applyPatch(doc(), [op])).toThrow(PatchError);
  });

  it("refuses keys that reach the objects JavaScript is built from", () => {
    const bad = [
      { op: "add", path: "/__proto__/polluted", value: true },
      { op: "add", path: "/pages/0/constructor/prototype/polluted", value: true },
      { op: "replace", path: "/toString", value: "x" },
    ] as const;
    for (const op of bad) expect(() => applyPatch(doc(), [op])).toThrow(PatchError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
