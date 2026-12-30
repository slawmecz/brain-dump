import type Anthropic from "@anthropic-ai/sdk";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { Budget, dailyLimit, monthBudget, mostCost, usedBy } from "./budget";

const answer = (usage: object, model = "claude-sonnet-5-6") =>
  ({ model, usage }) as unknown as Anthropic.Beta.BetaMessage;

const iteration = (type: string, model: string, tokens: object) => ({
  type,
  model,
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_creation: null,
  ...tokens,
});

describe("the assistant's budget", () => {
  it("reads dollars per month, with single months set apart", () => {
    expect(monthBudget("5, 2027-01: 20", "2027-01")).toBe(20_000_000);
    expect(monthBudget("5, 2027-01: 20", "2027-02")).toBe(5_000_000);
    expect(monthBudget("2.5", "2030-12")).toBe(2_500_000);
    expect(monthBudget(undefined, "2027-01")).toBe(0);
    expect(monthBudget("five", "2027-01")).toBe(0);
  });

  it("turns the assistant off when a setting reads otherwise than it looks", () => {
    for (const setting of ["2,5", "$5", "5 2027-01: 20", "5; 2027-01: 20"]) {
      expect(monthBudget(setting, "2027-01")).toBe(0);
    }
    expect(dailyLimit(undefined)).toBe(40);
    expect(dailyLimit("15")).toBe(15);
    expect(dailyLimit("0")).toBe(0);
    expect(dailyLimit("forty")).toBe(0);
  });

  it("prices every kind of token, in millionths of a dollar", () => {
    const used = usedBy(
      answer({
        input_tokens: 1000,
        cache_creation_input_tokens: 3000,
        cache_creation: { ephemeral_5m_input_tokens: 2000, ephemeral_1h_input_tokens: 1000 },
        cache_read_input_tokens: 10_000,
        output_tokens: 500,
      }),
    );
    // $2 a million in, $2.50 and $4 to write the cache, $0.10 to read it, $10 out.
    expect(used).toEqual({ input: 14_000, output: 500, cost: 2000 + 5000 + 4000 + 1000 + 5000 });
  });

  it("counts a refused attempt and its retry on another model", () => {
    const used = usedBy(
      answer({
        input_tokens: 1200,
        output_tokens: 100,
        iterations: [
          iteration("message", "claude-sonnet-5-6", { input_tokens: 1000, output_tokens: 30 }),
          iteration("fallback_message", "claude-sonnet-5", {
            input_tokens: 1200,
            cache_read_input_tokens: 500,
            output_tokens: 100,
          }),
        ],
      }),
    );
    // Sonnet 5 reads the cache at $0.20 a million.
    expect(used).toEqual({ input: 2700, output: 130, cost: 2000 + 300 + 2400 + 100 + 1000 });
  });

  it("counts a model it doesn't know at the dearest prices", () => {
    const used = usedBy(answer({ input_tokens: 1000, output_tokens: 1000 }, "claude-new"));
    expect(used.cost).toBe(16_000 + 80_000);
  });

  it("sets aside enough for a retry on another model after a refusal", () => {
    expect(mostCost("claude-sonnet-5-6", 10_000, 16_000)).toBe(2 * (40_000 + 160_000));
  });

  const total = () => env.DB.prepare(`SELECT spent, held FROM ai_month`).first();
  // what `npm run admin -- budget release --yes` does
  const release = () =>
    env.DB.prepare(`UPDATE ai_month SET held = 0, releases = releases + 1`).run();

  it("never lets calls together go over the month's budget", async () => {
    const budget = new Budget(env.DB, "2027-02", 5_000_000);
    const first = await budget.hold(3_000_000);
    expect(first).not.toBeNull();
    expect(await budget.hold(2_000_000)).not.toBeNull();
    expect(await budget.hold(1)).toBeNull();
    await budget.settle(first!, 1_000_000);
    expect(await budget.hold(2_000_000)).not.toBeNull();
    expect(await budget.hold(1)).toBeNull();
    expect(await total()).toEqual({ spent: 1_000_000, held: 4_000_000 });
  });

  it("frees nothing twice when a running call's hold was given back by hand", async () => {
    const budget = new Budget(env.DB, "2027-02", 5_000_000);
    const running = await budget.hold(4_000_000);
    await release();
    await budget.settle(running!, 1_000_000);
    expect(await budget.hold(4_000_001)).toBeNull();
    expect(await budget.hold(4_000_000)).not.toBeNull();
  });

  it("keeps what a call holds when one that ran before the release ends", async () => {
    const budget = new Budget(env.DB, "2027-02", 5_000_000);
    const before = await budget.hold(2_000_000);
    await release();
    const after = await budget.hold(3_000_000);
    await budget.settle(before!, 500_000);
    expect(await total()).toEqual({ spent: 500_000, held: 3_000_000 });
    expect(await budget.hold(1_500_001)).toBeNull();
    await budget.settle(after!, 1_000_000);
    expect(await total()).toEqual({ spent: 1_500_000, held: 0 });
  });

  it("lets only one of two calls at once take the last of it", async () => {
    const budget = new Budget(env.DB, "2027-02", 5_000_000);
    const both = await Promise.all([budget.hold(3_000_000), budget.hold(3_000_000)]);
    expect(both.filter(Boolean)).toHaveLength(1);
  });

  it("refuses a first call that costs more than the whole budget", async () => {
    const budget = new Budget(env.DB, "2027-02", 5_000_000);
    expect(await budget.hold(5_000_001)).toBeNull();
    expect(await env.DB.prepare(`SELECT * FROM ai_month`).first()).toBeNull();
  });
});
