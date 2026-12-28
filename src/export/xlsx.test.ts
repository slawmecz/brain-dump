import { describe, expect, it } from "vitest";
import { unpack, xmlProblems } from "./test-helpers";
import { CUT, MAX_TEXT, xlsx, type Worksheet } from "./xlsx";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (xml: string) => xml.replace(/&(\w+);/g, (_, name: string) => ENTITIES[name]);

/** A sheet's cells by reference: their type and style, and their text or number. */
function cellsOf(xml: string) {
  const cells = new Map<string, { t?: string; s?: string; value: string }>();
  for (const [, attributes, inner = ""] of xml.matchAll(/<c ([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
    const a = Object.fromEntries(
      [...attributes.matchAll(/(\w+)="([^"]*)"/g)].map((m) => m.slice(1)),
    );
    const value =
      a.t === "inlineStr"
        ? decode(/<t[^>]*>(.*?)<\/t>/s.exec(inner)?.[1] ?? "")
        : (/<v>(.*?)<\/v>/.exec(inner)?.[1] ?? "");
    cells.set(a.r, { t: a.t, s: a.s, value });
  }
  return cells;
}

const long = "Dziennik. ".repeat(4_000);

const sheets: Worksheet[] = [
  {
    name: "Praca",
    rows: [
      ["Data", "Godz.", "Notatka"],
      [{ year: 2027, month: 1, day: 4 }, 4.5, "Dentysta 9:00"],
      [{ year: 1899, month: 12, day: 31 }, -20, `Tom & Jerry's <b>"show"</b>`],
      [{ year: 2000, month: 1, day: 1 }, 0, "a\u0001b\u0007c\td\ne\u000bf\ufffeg"],
      ["", "", "_x0041_ zostaje"],
      ["", "", long],
    ],
  },
  { name: "Budżet: 2027/28?", rows: [["x"]] },
  { name: "praca", rows: [["x"]] },
  { name: "[]:*?/\\", fallback: "rachunki", rows: [["x"]] },
  { name: "Bardzo długi tytuł zakładki ze sportem", suffix: " (dni)", rows: [["x"]] },
  { name: "History", rows: [["x"]] },
  { name: "'Cytat'", rows: [["x"]] },
];

describe("xlsx", () => {
  const book = unpack(xlsx(sheets, new Date(2027, 0, 4, 12)));
  const part = (name: string) => book.files.get(name)!.toString("utf8");
  const first = cellsOf(part("xl/worksheets/sheet1.xml"));

  it("holds the parts of a workbook, each of them well-formed XML", () => {
    expect(book.names).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      ...sheets.map((_, i) => `xl/worksheets/sheet${i + 1}.xml`),
    ]);
    for (const name of book.names) expect(xmlProblems(part(name)), name).toEqual([]);
  });

  it("links every sheet to its part and its content type", () => {
    const relations = part("xl/_rels/workbook.xml.rels").matchAll(
      /Id="(\w+)" Type="[^"]*\/(\w+)" Target="([^"]+)"/g,
    );
    const byId = new Map([...relations].map(([, id, type, target]) => [id, { type, target }]));
    const types = part("[Content_Types].xml");
    const ids = [...part("xl/workbook.xml").matchAll(/r:id="(\w+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(sheets.length);
    for (const id of ids) {
      const { type, target } = byId.get(id)!;
      expect(type).toBe("worksheet");
      expect(book.files.has(`xl/${target}`)).toBe(true);
      expect(types).toContain(
        `<Override PartName="/xl/${target}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      );
    }
    expect([...byId.values()]).toContainEqual({ type: "styles", target: "styles.xml" });
  });

  it("names the sheets in order, the way Excel allows", () => {
    const names = [...part("xl/workbook.xml").matchAll(/<sheet name="([^"]*)"/g)];
    expect(names.map((m) => decode(m[1]))).toEqual([
      "Praca",
      "Budżet 2027 28",
      "praca (2)",
      "rachunki",
      "Bardzo długi tytuł zakład (dni)",
      "History (2)",
      "Cytat",
    ]);
  });

  it("writes numbers as numbers and days as dates", () => {
    expect(first.get("A1")).toEqual({ t: "inlineStr", s: "2", value: "Data" });
    expect(first.get("A2")).toEqual({ s: "1", value: "46391" });
    expect(first.get("A4")).toEqual({ s: "1", value: "36526" });
    expect(first.get("B2")).toEqual({ value: "4.5" });
    expect(first.get("B3")).toEqual({ value: "-20" });
    expect(first.get("B4")).toEqual({ value: "0" });
    // Excel has no dates before 1900.
    expect(first.get("A3")).toEqual({ t: "inlineStr", value: "1899-12-31" });
    expect(first.has("A5")).toBe(false);
    const xfs = /<cellXfs[^>]*>(.*?)<\/cellXfs>/s.exec(part("xl/styles.xml"))![1];
    expect([...xfs.matchAll(/<xf numFmtId="(\d+)"/g)].map((m) => m[1])).toEqual([
      "0",
      "14",
      "0",
      "0",
    ]);
  });

  it("escapes text and leaves out the characters XML does not allow", () => {
    expect(part("xl/worksheets/sheet1.xml")).toContain(
      "Tom &amp; Jerry&apos;s &lt;b&gt;&quot;show&quot;&lt;/b&gt;",
    );
    expect(first.get("C3")?.value).toBe(`Tom & Jerry's <b>"show"</b>`);
    expect(first.get("C4")).toEqual({ t: "inlineStr", s: "3", value: "abc\td\nefg" });
    expect(first.get("C5")?.value).toBe("_x005F_x0041_ zostaje");
  });

  it("cuts text longer than an Excel cell holds", () => {
    const text = first.get("C6")!.value;
    expect(text).toHaveLength(MAX_TEXT);
    expect(text).toBe(long.slice(0, MAX_TEXT - CUT.length) + CUT);
  });

  it("needs a sheet", () => {
    expect(() => xlsx([], new Date())).toThrow("at least one sheet");
  });
});
