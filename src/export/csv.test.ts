import { describe, expect, it } from "vitest";
import { csv } from "./csv";
import { parseCsv } from "./test-helpers";

describe("csv", () => {
  it("writes plain fields as they are, after a BOM, with CRLF line ends", () => {
    expect(
      csv([
        ["Data", "Godz."],
        ["2027-01-04", "4.5"],
      ]),
    ).toBe("\uFEFFData,Godz.\r\n2027-01-04,4.5\r\n");
  });

  it("reads back every value exactly", () => {
    const rows = [
      ['Mówi: "dzień dobry"', "a,b", '""'],
      ["średnik; w środku", "linia 1\nlinia 2", "CR\rsam"],
      ["CRLF\r\nw środku", " spacja z przodu", "spacja z tyłu "],
      ["\ttabulator", "", "Zażółć gęślą jaźń"],
      ["😀 emoji", "Dentysta 9:00", ","],
    ];
    const text = csv(rows);
    expect(text.startsWith("\uFEFF")).toBe(true);
    expect(parseCsv(text.slice(1))).toEqual(rows);
  });

  it("marks text that Excel would run as a formula, and leaves numbers alone", () => {
    expect(csv([["=1+1", "-kupić mleko", "@a", "+48 600", "-20", "+4.5"]])).toBe(
      "\uFEFF'=1+1,'-kupić mleko,'@a,'+48 600,-20,+4.5\r\n",
    );
    // Also behind a tab or a carriage return, which some programs drop before they read it.
    expect(csv([["\t=1+1", "\r=1+1"]])).toBe("\uFEFF'\t=1+1,\"'\r=1+1\"\r\n");
  });

  it("keeps a row of one empty field", () => {
    expect(parseCsv(csv([["a"], [""], ["b"]]).slice(1))).toEqual([["a"], [""], ["b"]]);
  });
});
