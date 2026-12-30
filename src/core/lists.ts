// Bullet points in plain text: a line that starts with a mark is an item of a list.

/** What a key types instead: the text from `from` to `to` becomes `text`, and the cursor goes after it. */
export interface Edit {
  from: number;
  to: number;
  text: string;
}

/** An item's mark at the start of its line: a bullet, a dash, a star or a number such as "3.". */
const ITEM = /^(\s*)(•|-|\*|\d{1,3}\.) /;

const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;

/** A space typed after a "-" or "*" alone at the start of a line makes it a bullet. */
export function bulletOnSpace(text: string, start: number, end: number): Edit | null {
  if (start !== end) return null;
  const from = lineStart(text, start);
  const dash = /^(\s*)[-*]$/.exec(text.slice(from, start));
  if (!dash) return null;
  return { from: from + dash[1].length, to: start, text: "• " };
}

/**
 * Enter in an item of a list starts the next one, with the next number in a numbered list.
 * Enter in an empty item ends the list. Null outside a list, where Enter is a new line.
 */
export function nextItem(text: string, start: number, end: number): Edit | null {
  const from = lineStart(text, start);
  const item = ITEM.exec(text.slice(from, start));
  if (!item) return null;
  const lineEnd = text.indexOf("\n", end);
  const rest = text.slice(end, lineEnd < 0 ? text.length : lineEnd);
  if (from + item[0].length === start && !rest.trim()) return { from, to: end, text: "" };
  const mark = item[2].endsWith(".") ? `${Number.parseInt(item[2], 10) + 1}.` : item[2];
  return { from: start, to: end, text: `\n${item[1]}${mark} ` };
}

/** What a key does to a box with lists: Enter in a list, or a space after a dash; null otherwise. */
export function listKey(
  key: { inputType: string; data: string | null },
  text: string,
  start: number,
  end: number,
): Edit | null {
  if (key.inputType === "insertLineBreak" || key.inputType === "insertParagraph")
    return nextItem(text, start, end);
  if (key.inputType === "insertText" && key.data === " ") return bulletOnSpace(text, start, end);
  return null;
}
