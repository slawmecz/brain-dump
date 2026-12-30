// A semicolon is quoted too: some programs guess it as the separator (Polish Excel uses it).
const QUOTED = /[",;\r\n]|^\s|\s$/;

// Excel runs a field that starts with = + - or @ as a formula, and some programs do so after a
// tab or a carriage return in front of them. Such text gets an apostrophe in front, Excel's own
// mark for text; a number such as -20 stays a number.
const FORMULA = /^[\t\r]*[=+\-@]/;
const NUMBER = /^[+-]?\d+(\.\d+)?$/;

function field(value: string): string {
  const text = FORMULA.test(value) && !NUMBER.test(value) ? `'${value}` : value;
  return QUOTED.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

// A row of one empty field would be an empty line, which readers skip.
const line = (row: string[]) => (row.length === 1 && !row[0] ? '""' : row.map(field).join(","));

/** RFC 4180 with CRLF line ends, after a BOM so that Excel reads it as UTF-8. */
export function csv(rows: string[][]): string {
  return "\uFEFF" + rows.map((row) => line(row) + "\r\n").join("");
}
