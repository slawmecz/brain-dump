import { dayKey } from "../core/dates.ts";
import type { Day } from "../core/days.ts";
import { zip } from "./zip.ts";

/** A cell: text, a number, or a day, which Excel gets as a real date. */
export type Value = string | number | Day;

export interface Worksheet {
  name: string;
  /** Kept whole when a long name is shortened, e.g. " (dni)". */
  suffix?: string;
  /** Used when nothing of `name` is left after taking out what Excel does not allow. */
  fallback?: string;
  /** The first row is the header: bold, and it stays in view while scrolling. */
  rows: Value[][];
}

/** Excel's limit for the text of one cell. Longer text is cut and ends with CUT. */
export const MAX_TEXT = 32_767;
export const CUT = " […]";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

// Indexes into cellXfs below.
const DATE = 1;
const HEADER = 2;
const WRAP = 3;

const STYLES =
  `${XML}<styleSheet xmlns="${MAIN}">` +
  `<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font>` +
  `<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill>` +
  `<fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="4">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">` +
  `<alignment vertical="top"/></xf>` +
  `<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" ` +
  `applyAlignment="1"><alignment vertical="top"/></xf>` +
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">` +
  `<alignment vertical="top" wrapText="1"/></xf></cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

// Characters XML 1.0 does not allow, lone halves of surrogate pairs included.
const NOT_XML =
  /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ENTITIES[c]);

function contentTypes(sheets: number): string {
  const type = (part: string) =>
    `application/vnd.openxmlformats-officedocument.spreadsheetml.${part}+xml`;
  const overrides = [
    `<Override PartName="/xl/workbook.xml" ContentType="${type("sheet.main")}"/>`,
    `<Override PartName="/xl/styles.xml" ContentType="${type("styles")}"/>`,
    ...Array.from(
      { length: sheets },
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type("worksheet")}"/>`,
    ),
  ];
  return (
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>${overrides.join("")}</Types>`
  );
}

function relationships(targets: [type: string, target: string][]): string {
  const items = targets.map(
    ([type, target], i) =>
      `<Relationship Id="rId${i + 1}" Type="${RELATIONS}/${type}" Target="${target}"/>`,
  );
  return (
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `${items.join("")}</Relationships>`
  );
}

/** At most 31 characters, none of []:*?/\ and no apostrophe at either end. */
function sheetName(name: string, suffix = ""): string {
  const tidy = (text: string) => text.replace(/^['\s]+|['\s]+$/g, "");
  const chars = [...tidy(name.replace(NOT_XML, "").replace(/[[\]:*?/\\\s]+/g, " "))];
  while (chars.join("").length + suffix.length > 31) chars.pop();
  const base = tidy(chars.join(""));
  return base && base + suffix;
}

function workbook(sheets: Worksheet[]): string {
  const taken = new Set(["history"]); // Excel keeps this name for itself
  const items = sheets.map(({ name: wanted, suffix, fallback }, i) => {
    const base = sheetName(wanted, suffix) || sheetName(fallback ?? "", suffix) || `Sheet${i + 1}`;
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = sheetName(base, ` (${n})`);
    taken.add(name.toLowerCase());
    return `<sheet name="${escape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`;
  });
  return (
    `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}">` +
    `<bookViews><workbookView/></bookViews><sheets>${items.join("")}</sheets></workbook>`
  );
}

function column(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

// Days since 30 December 1899. Excel takes 1900 for a leap year, so this is right from March 1900.
function serial({ year, month, day }: Day): number | null {
  const days = (new Date(0).setUTCFullYear(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 864e5;
  return days >= 61 && days <= 2_958_465 ? days : null;
}

function fit(text: string): string {
  if (text.length <= MAX_TEXT) return text;
  return text.slice(0, MAX_TEXT - CUT.length).replace(/[\ud800-\udbff]$/, "") + CUT;
}

function cell(value: Value, ref: string, header: boolean, width: number): string {
  if (typeof value === "number" && Number.isFinite(value))
    return `<c r="${ref}"><v>${value}</v></c>`;
  if (typeof value === "object") {
    const days = serial(value);
    if (days !== null) return `<c r="${ref}" s="${DATE}"><v>${days}</v></c>`;
  }
  const raw =
    typeof value === "object" ? dayKey(value.year, value.month, value.day) : String(value);
  const text = fit(raw.replace(NOT_XML, ""));
  if (!text) return "";
  const style = header ? HEADER : text.includes("\n") || text.length > width ? WRAP : 0;
  // Excel reads _x0041_ as an escaped "A": its leading underscore is escaped to keep it as typed.
  const xml = escape(text).replace(/_(?=x[0-9a-fA-F]{4}_)/g, "_x005F_");
  return `<c r="${ref}"${style ? ` s="${style}"` : ""} t="inlineStr"><is><t xml:space="preserve">${xml}</t></is></c>`;
}

function columnWidths(rows: Value[][]): number[] {
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((value, i) => {
      let chars = 10;
      if (typeof value === "number") chars = String(value).length;
      else if (typeof value === "string") {
        chars = value.split("\n").reduce((most, line) => Math.max(most, line.length), 0);
      }
      widths[i] = Math.min(60, Math.max(widths[i] ?? 8, chars + 2));
    });
  }
  return widths;
}

function worksheet(rows: Value[][], first: boolean): string {
  const widths = columnWidths(rows);
  const cols = widths
    .map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`)
    .join("");
  const data = rows.map((row, r) => {
    const cells = row.map((value, c) => cell(value, `${column(c)}${r + 1}`, r === 0, widths[c]));
    return `<row r="${r + 1}">${cells.join("")}</row>`;
  });
  return (
    `${XML}<worksheet xmlns="${MAIN}"><sheetViews>` +
    `<sheetView workbookViewId="0"${first ? ' tabSelected="1"' : ""}>` +
    `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView>` +
    `</sheetViews>${cols && `<cols>${cols}</cols>`}<sheetData>${data.join("")}</sheetData></worksheet>`
  );
}

/** An Excel workbook (Office Open XML) with one sheet per worksheet, in order. */
export function xlsx(sheets: Worksheet[], date: Date): Uint8Array<ArrayBuffer> {
  if (!sheets.length) throw new Error("A workbook needs at least one sheet.");
  for (const { name, rows } of sheets) {
    if (rows.length > 1_048_576 || rows.some((row) => row.length > 16_384)) {
      throw new Error(`The sheet ${name} has more rows or columns than Excel allows.`);
    }
  }
  const parts = sheets.map((_, i) => `worksheets/sheet${i + 1}.xml`);
  return zip(
    [
      { name: "[Content_Types].xml", data: contentTypes(sheets.length) },
      { name: "_rels/.rels", data: relationships([["officeDocument", "xl/workbook.xml"]]) },
      { name: "xl/workbook.xml", data: workbook(sheets) },
      {
        name: "xl/_rels/workbook.xml.rels",
        data: relationships([
          ...parts.map((part): [string, string] => ["worksheet", part]),
          ["styles", "styles.xml"],
        ]),
      },
      { name: "xl/styles.xml", data: STYLES },
      ...sheets.map((sheet, i) => ({
        name: `xl/${parts[i]}`,
        data: worksheet(sheet.rows, i === 0),
      })),
    ],
    date,
  );
}
