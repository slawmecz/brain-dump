import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatLine } from "./Assistant";
import { keepChat, keptChat } from "./chat";

function storage() {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  return saved;
}

const asked = (text: string): ChatLine => ({ role: "user", text });
const answered = (text: string): ChatLine => ({ role: "assistant", text });

describe("the talk with the assistant on this device", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is there again for the same account, with what takes a change back", () => {
    storage();
    const notes = [{ page: "log", row: "2027-01-05", col: "note", value: "Pomiary", was: "" }];
    const chat: ChatLine[] = [
      asked("Wpisz dziś pomiary"),
      { role: "assistant", text: "Wpisałem.", undo: { base: 3, version: 4 }, notes },
    ];
    keepChat(7, chat);
    expect(keptChat(7)).toEqual(chat);
    expect(keptChat(8)).toEqual([]);
    expect(keptChat(undefined)).toEqual([]);
  });

  it("keeps the last 40 lines, and no question whose answer never came", () => {
    const saved = storage();
    const chat = [...Array(30)].flatMap((_, i) => [asked(`q${i}`), answered(`a${i}`)]);
    keepChat(7, [...chat, asked("q30")]);
    expect(JSON.parse(saved.get("chat-7")!)).toHaveLength(40);
    const kept = keptChat(7);
    expect(kept).toHaveLength(39);
    expect(kept[0]).toEqual(answered("a10"));
    expect(kept.at(-1)).toEqual(answered("a29"));
  });

  it("starts empty when what is kept can't be read, and the screen still shows the talk", () => {
    const saved = storage();
    saved.set("chat-7", "{not json");
    expect(keptChat(7)).toEqual([]);
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    });
    expect(() => keepChat(7, [asked("Wpisz")])).not.toThrow();
  });
});
