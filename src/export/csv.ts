// A semicolon is quoted too: some programs guess it as the separator (Polish Excel uses it).
const QUOTED = /[",;\r\n]|^\s|\s$/;

const field = (text: string) => (QUOTED.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

// A row of one empty field would be an empty line, which readers skip.
const line = (row: string[]) => (row.length === 1 && !row[0] ? '""' : row.map(field).join(","));

/** RFC 4180 with CRLF line ends, after a BOM so that Excel reads it as UTF-8. */
export function csv(rows: string[][]): string {
  return "\uFEFF" + rows.map((row) => line(row) + "\r\n").join("");
}
