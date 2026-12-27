import Anthropic from "@anthropic-ai/sdk";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { starterLayout, type Layout } from "../src/core/layout";
import type { Bindings } from "./app";
import type { Claude } from "./assistant";
import { DAY, signUp, testApp } from "./test-helpers";

type Request = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Message = Anthropic.Beta.BetaMessage;
type Step = Message | Error | (() => Promise<Message>);

/** Plays back prepared answers and keeps a copy of every request. */
class FakeClaude implements Claude {
  requests: Request[] = [];

  constructor(public steps: Step[]) {}

  async create(request: Request) {
    this.requests.push(structuredClone(request));
    const step = this.steps.shift();
    if (!step) throw new Error("the test has no answer prepared");
    if (step instanceof Error) throw step;
    return typeof step === "function" ? step() : step;
  }
}

let toolIds = 0;

function message(stop_reason: string, content: unknown[]): Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content,
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50 },
  } as unknown as Message;
}

const text = (reply: string) => message("end_turn", [{ type: "text", text: reply }]);
const tool = (name: string, input: unknown) =>
  message("tool_use", [{ type: "tool_use", id: `toolu_${++toolIds}`, name, input }]);
const change = (...operations: unknown[]) => tool("change_layout", { operations });
const undo = () => tool("undo_layout", {});
const op = (kind: string, path: string, value?: unknown) => ({
  op: kind,
  path,
  from: null,
  value: value === undefined ? null : JSON.stringify(value),
});

/** The tool results the model got back with the request. */
const results = (request: Request) =>
  request.messages.at(-1)!.content as Anthropic.Beta.BetaToolResultBlockParam[];

async function setup(steps: Step[], bindings: Partial<Bindings> = {}) {
  const claude = new FakeClaude(steps);
  const t = testApp(
    { AI_EMAILS: "kasia@example.com", ANTHROPIC_API_KEY: "test-key", ...bindings },
    { claude: () => claude },
  );
  const { browser, user } = await signUp(t, "kasia@example.com");
  await browser.json("/layout", { base: 0, layout: starterLayout("pl") });
  const ask = (said = "Zmień nazwę pierwszej zakładki na Praca") =>
    browser.call("/assistant", { chat: [{ role: "user", text: said }] });
  const current = async () => {
    const reply = await browser.json("/sync", {
      app: 1,
      user: user.id,
      cursor: 0,
      layoutVersion: 0,
      cells: [],
    });
    return reply.layout as { version: number; data: Layout };
  };
  return { t, claude, browser, ask, current };
}

describe("assistant", () => {
  it("is only for accounts on the list", async () => {
    const { ask, claude } = await setup([text("x")], { AI_EMAILS: "someone@example.com" });
    expect((await ask()).status).toBe(403);
    expect(claude.requests).toHaveLength(0);
  });

  it("says so when no API key is set", async () => {
    const { ask, claude } = await setup([text("x")], { ANTHROPIC_API_KEY: "" });
    expect((await ask()).status).toBe(503);
    expect(claude.requests).toHaveLength(0);
  });

  it("needs the chat to end with what the user said", async () => {
    const { browser } = await setup([]);
    const chat = [
      { role: "user", text: "Dodaj kolumnę" },
      { role: "assistant", text: "Jaką?" },
    ];
    expect((await browser.call("/assistant", { chat })).status).toBe(400);
  });

  it("changes the layout and answers", async () => {
    const answer = change(op("replace", "/pages/0/title", "Praca"));
    const { ask, claude, current } = await setup([
      answer,
      text("Zmieniłem nazwę zakładki na Praca."),
    ]);
    const res = await ask();
    expect(await res.json()).toEqual({
      reply: "Zmieniłem nazwę zakładki na Praca.",
      changed: true,
    });
    const layout = await current();
    expect(layout.version).toBe(2);
    expect(layout.data.pages[0].title).toBe("Praca");

    const [first, second] = claude.requests;
    expect(first).toMatchObject({
      model: "claude-opus-5-5",
      speed: "fast",
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      tools: [
        { name: "change_layout", strict: true },
        { name: "undo_layout", strict: true },
      ],
      messages: [{ role: "user", content: "Zmień nazwę pierwszej zakładki na Praca" }],
    });
    const system = first.system as Anthropic.Beta.BetaTextBlockParam[];
    const [heading, shown] = system[1].text.split("\n");
    expect(heading).toBe("The current layout:");
    expect(JSON.parse(shown)).toEqual(starterLayout("pl"));
    // The model's own turn goes back as it came, then the result of its tool call.
    expect(second.messages[1]).toEqual({ role: "assistant", content: answer.content });
    expect(results(second)).toMatchObject([
      { type: "tool_result", content: "Saved.", is_error: false },
    ]);
    expect(second.system).toEqual(first.system);
  });

  it("hands mistakes back to the model and saves only the fixed change", async () => {
    const { ask, claude, current } = await setup([
      change(op("replace", "/fontSize", 8)),
      change(op("replace", "/fontSize", 16)),
      text("Ustawiłem najmniejsze litery, jakie się da."),
    ]);
    expect(await (await ask("Zmniejsz litery do 8")).json()).toMatchObject({ changed: true });
    expect(results(claude.requests[1])).toMatchObject([
      {
        is_error: true,
        content: "Not saved. Mistakes:\nfontSize: Invalid value: Expected >=16 but received 8",
      },
    ]);
    expect(results(claude.requests[2])).toMatchObject([{ is_error: false, content: "Saved." }]);
    const layout = await current();
    expect(layout.version).toBe(2);
    expect(layout.data.fontSize).toBe(16);
  });

  it("refuses operations that don't fit, and changes nothing", async () => {
    const { ask, claude, current } = await setup([
      change(op("replace", "/pages/9/title", "x")),
      change({ op: "add", path: "/pages/0/note", from: null, value: "{not json" }),
      change(op("add", "/__proto__/polluted", 1)),
      change({ op: "copy", path: "/pages/0", from: "/pages/1", value: null }),
      tool("delete_everything", {}),
      text("Nie udało się."),
    ]);
    expect(await (await ask()).json()).toEqual({ reply: "Nie udało się.", changed: false });
    const errors = claude.requests.slice(1).map((request) => results(request)[0]);
    expect(errors.map((e) => e.is_error)).toEqual([true, true, true, true, true]);
    expect(errors.map((e) => e.content)).toEqual([
      "/pages/9/title: no such place",
      expect.stringContaining("JSON"),
      "/__proto__/polluted: not allowed",
      "The operations don't match the tool's schema.",
      "There is no tool called delete_everything.",
    ]);
    expect((await current()).version).toBe(1);
  });

  it("takes changes back one step at a time", async () => {
    const { ask, claude, current } = await setup([
      change(op("replace", "/pages/0/title", "A")),
      text("ok"),
      change(op("replace", "/pages/0/title", "B")),
      text("ok"),
      undo(),
      text("ok"),
      undo(),
      text("ok"),
      undo(),
      text("Nie ma już czego cofać."),
    ]);
    const title = async () => (await current()).data.pages[0].title;
    await ask("A");
    await ask("B");
    expect(await title()).toBe("B");
    await ask("cofnij");
    expect(await title()).toBe("A");
    await ask("cofnij");
    expect(await title()).toBe("Dziennik");
    await ask("cofnij");
    expect(await title()).toBe("Dziennik");
    expect(results(claude.requests[9])).toMatchObject([
      { is_error: true, content: "There is no earlier change to take back." },
    ]);
    // Every step is a version of its own; nothing was overwritten.
    const versions = await env.DB.prepare(
      `SELECT version, restores FROM layouts ORDER BY version`,
    ).all();
    expect(versions.results).toEqual([
      { version: 1, restores: null },
      { version: 2, restores: null },
      { version: 3, restores: null },
      { version: 4, restores: 2 },
      { version: 5, restores: 1 },
    ]);
  });

  it("does not save over a change made meanwhile on another device", async () => {
    const { ask, claude, browser, current } = await setup([]);
    claude.steps.push(async () => {
      // While the model thinks, the layout changes elsewhere.
      await browser.json("/layout", { base: 1, layout: { ...starterLayout("pl"), fontSize: 24 } });
      return change(op("replace", "/pages/0/title", "Praca"));
    }, text("Spróbuj jeszcze raz."));
    expect(await (await ask()).json()).toEqual({ reply: "Spróbuj jeszcze raz.", changed: false });
    expect(results(claude.requests[1])[0]).toMatchObject({ is_error: true });
    const layout = await current();
    expect(layout.version).toBe(2);
    expect(layout.data.fontSize).toBe(24);
    expect(layout.data.pages[0].title).toBe("Dziennik");
  });

  it("keeps to the daily limit", async () => {
    const { t, ask, claude } = await setup([text("1"), text("2"), text("3")], {
      AI_DAILY_LIMIT: "2",
    });
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(429);
    expect(claude.requests).toHaveLength(2);
    t.clock.now += DAY;
    expect((await ask()).status).toBe(200);
  });

  it("counts the tokens of every call", async () => {
    const { ask } = await setup([change(op("replace", "/fontSize", 24)), text("Gotowe.")]);
    await ask();
    const usage = await env.DB.prepare(`SELECT day, requests, input, output FROM ai_usage`).first();
    expect(usage).toEqual({ day: "2027-01-05", requests: 1, input: 300, output: 40 });
  });

  it("switches to standard speed when fast mode is busy", async () => {
    const busy = new Anthropic.RateLimitError(429, undefined, "busy", new Headers());
    const { ask, claude } = await setup([busy, text("Gotowe.")]);
    expect(await (await ask()).json()).toEqual({ reply: "Gotowe.", changed: false });
    expect(claude.requests.map((r) => r.speed)).toEqual(["fast", "standard"]);
  });

  it("answers 502 when the API fails, keeping what was saved and counted", async () => {
    const down = new Anthropic.InternalServerError(500, undefined, "down", new Headers());
    const { ask, current } = await setup([change(op("replace", "/pages/0/title", "Praca")), down]);
    expect((await ask()).status).toBe(502);
    expect((await current()).data.pages[0].title).toBe("Praca");
    const usage = await env.DB.prepare(`SELECT input, output FROM ai_usage`).first();
    expect(usage).toEqual({ input: 150, output: 20 });
  });

  it("gives an empty reply after a refusal", async () => {
    const { ask } = await setup([message("refusal", [])]);
    expect(await (await ask()).json()).toEqual({ reply: "", changed: false });
  });

  it("stops after six model calls", async () => {
    const steps = Array.from({ length: 8 }, () => change(op("replace", "/fontSize", 8)));
    const { ask, claude } = await setup(steps);
    expect(await (await ask()).json()).toEqual({ reply: "", changed: false });
    expect(claude.requests).toHaveLength(6);
  });

  it("sends the last 20 messages, starting with the user's", async () => {
    const { browser, claude } = await setup([text("ok")]);
    const chat = Array.from({ length: 25 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      text: `m${i}`,
    }));
    expect((await browser.call("/assistant", { chat })).status).toBe(200);
    const sent = claude.requests[0].messages;
    expect(sent).toHaveLength(19);
    expect(sent[0]).toEqual({ role: "user", content: "m6" });
  });
});
