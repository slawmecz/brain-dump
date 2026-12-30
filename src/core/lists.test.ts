import { describe, expect, it } from "vitest";
import { bulletOnSpace, type Edit, listKey, nextItem } from "./lists";

/** Text with "|" where the cursor is, as the functions see it. */
function at(marked: string): [string, number, number] {
  const cursor = marked.indexOf("|");
  return [marked.replace("|", ""), cursor, cursor];
}

/** The text a key at "|" leaves, with "|" where the cursor goes; null if the key types as usual. */
function typed(key: (text: string, start: number, end: number) => Edit | null, marked: string) {
  const [text, start, end] = at(marked);
  const edit = key(text, start, end);
  return edit && `${text.slice(0, edit.from)}${edit.text}|${text.slice(edit.to)}`;
}

describe("bullet points", () => {
  it("makes a bullet of a dash or a star at the start of a line", () => {
    expect(typed(bulletOnSpace, "-|")).toBe("• |");
    expect(typed(bulletOnSpace, "Plan:\n*|")).toBe("Plan:\n• |");
    expect(typed(bulletOnSpace, "Plan:\n  -|\nkoniec")).toBe("Plan:\n  • |\nkoniec");
  });

  it("leaves a dash anywhere else, and a space over a selection, as they are", () => {
    expect(typed(bulletOnSpace, "5 -|")).toBeNull();
    expect(typed(bulletOnSpace, "-5|")).toBeNull();
    expect(typed(bulletOnSpace, "|")).toBeNull();
    expect(bulletOnSpace("-x", 1, 2)).toBeNull();
  });

  it("starts the next item on Enter, and the next number in a numbered list", () => {
    expect(typed(nextItem, "• mleko|")).toBe("• mleko\n• |");
    expect(typed(nextItem, "Plan:\n- mleko|\nkoniec")).toBe("Plan:\n- mleko\n- |\nkoniec");
    expect(typed(nextItem, "  * jajka|")).toBe("  * jajka\n  * |");
    expect(typed(nextItem, "9. czytać|")).toBe("9. czytać\n10. |");
  });

  it("splits an item at the cursor, and puts an empty one above when the cursor is at its start", () => {
    expect(typed(nextItem, "• mle|ko")).toBe("• mle\n• |ko");
    expect(typed(nextItem, "• |mleko")).toBe("• \n• |mleko");
  });

  it("ends the list on Enter in an empty item", () => {
    expect(typed(nextItem, "• mleko\n• |")).toBe("• mleko\n|");
    expect(typed(nextItem, "1. a\n2. |\nkoniec")).toBe("1. a\n|\nkoniec");
  });

  it("leaves Enter outside a list to make a new line", () => {
    expect(typed(nextItem, "Zwykły tekst|")).toBeNull();
    expect(typed(nextItem, "• mleko\nZwykły tekst|")).toBeNull();
    expect(typed(nextItem, "|• mleko")).toBeNull();
    expect(typed(nextItem, "-mleko|")).toBeNull();
  });

  it("acts on Enter and on a space only", () => {
    const press = (key: { inputType: string; data: string | null }) => (text: string, at: number) =>
      listKey(key, text, at, at);
    const enter = { inputType: "insertLineBreak", data: null };
    expect(typed(press(enter), "• a|")).toBe("• a\n• |");
    expect(typed(press({ ...enter, inputType: "insertParagraph" }), "• a|")).toBe("• a\n• |");
    expect(typed(press({ inputType: "insertText", data: " " }), "-|")).toBe("• |");
    expect(typed(press({ inputType: "insertText", data: "x" }), "-|")).toBeNull();
    expect(typed(press({ inputType: "insertFromPaste", data: null }), "• a|")).toBeNull();
  });
});
