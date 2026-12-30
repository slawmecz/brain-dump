import type Anthropic from "@anthropic-ai/sdk";

type Message = Anthropic.Beta.BetaMessage;

/** Dollars per million tokens, from the API's pricing page (checked 2026-12-27). */
interface Price {
  input: number;
  /** Writing the prompt cache for 5 minutes, and for an hour. */
  write: number;
  writeHour: number;
  read: number;
  output: number;
}

const SONNET = { input: 2, write: 2.5, writeHour: 4, output: 10 };

const PRICES: Record<string, Price> = {
  "claude-sonnet-5-6": { ...SONNET, read: 0.1 },
  // A refused request is tried again on one of these, at the same prices but for cache reads.
  "claude-sonnet-5-5": { ...SONNET, read: 0.1 },
  "claude-sonnet-5": { ...SONNET, read: 0.2 },
};

/** Any other model counts at the dearest prices the API lists, so the budget holds anyway. */
const DEAREST: Price = { input: 16, write: 20, writeHour: 32, read: 1.6, output: 80 };

const priceOf = (model: string | null | undefined) => PRICES[model ?? ""] ?? DEAREST;

export interface Used {
  input: number;
  output: number;
  /** Millionths of a dollar. */
  cost: number;
}

/** Tokens and cost of one call, a refused attempt and its retry on another model included. */
export function usedBy(message: Message): Used {
  const usage = message.usage;
  const parts = usage.iterations?.length ? usage.iterations : [usage];
  const used = { input: 0, output: 0, cost: 0 };
  for (const part of parts) {
    const price = priceOf(("model" in part && part.model) || message.model);
    const written = part.cache_creation_input_tokens ?? 0;
    const hour = part.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    const read = part.cache_read_input_tokens ?? 0;
    used.input += part.input_tokens + written + read;
    used.output += part.output_tokens;
    used.cost +=
      part.input_tokens * price.input +
      (written - hour) * price.write +
      hour * price.writeHour +
      read * price.read +
      part.output_tokens * price.output;
  }
  used.cost = Math.ceil(used.cost);
  return used;
}

/**
 * The most one call can cost: every prompt token written to the cache for an hour, every output
 * token allowed, and the same again for a retry on another model after a refusal.
 */
export function mostCost(model: string, promptTokens: number, maxTokens: number): number {
  const price = priceOf(model);
  return Math.ceil(2 * (promptTokens * price.writeHour + maxTokens * price.output));
}

/**
 * The month's budget in millionths of a dollar. The setting gives dollars, with exceptions for
 * single months: "5, 2027-01: 20". Without a setting the budget is 0 and the assistant is off;
 * a setting that can't be read ("2,5", "$5") turns it off too, and says why in the log.
 */
export function monthBudget(setting: string | undefined, month: string): number {
  const dollars = new Map<string, number>();
  for (const part of (setting ?? "").split(",")) {
    if (!part.trim()) continue;
    const found = /^\s*(?:(\d{4}-\d{2})\s*:)?\s*(\d+(?:\.\d+)?)\s*$/.exec(part);
    if (!found || dollars.has(found[1] ?? "")) {
      console.error(`AI_BUDGET can't be read: "${setting}"`);
      return 0;
    }
    dollars.set(found[1] ?? "", Number(found[2]));
  }
  return Math.round((dollars.get(month) ?? dollars.get("") ?? 0) * 1_000_000);
}

/** Assistant requests one account may make in a day: 40 when not set, 0 turns it off. */
export function dailyLimit(setting: string | undefined): number {
  if (!setting?.trim()) return 40;
  const limit = Number(setting);
  if (Number.isInteger(limit) && limit >= 0) return limit;
  console.error(`AI_DAILY_LIMIT can't be read: "${setting}"`);
  return 0;
}

/** What one call set aside, and how many times the month's holds had been given back by then. */
export interface Hold {
  amount: number;
  releases: number;
}

/** What all accounts together may spend on the assistant in one month. */
export class Budget {
  constructor(
    private db: D1Database,
    readonly month: string,
    readonly limit: number,
  ) {}

  /**
   * Sets aside the most a model call can cost, unless that doesn't fit in the month's budget
   * next to what was spent and what other calls have set aside. One statement, so two requests
   * at once can't both take the last of it.
   */
  async hold(amount: number): Promise<Hold | null> {
    const row = await this.db
      .prepare(
        `INSERT INTO ai_month (month, held) SELECT ?1, ?2 WHERE ?2 <= ?3
         ON CONFLICT (month) DO UPDATE SET held = held + excluded.held
           WHERE spent + held + excluded.held <= ?3
         RETURNING releases`,
      )
      .bind(this.month, amount, this.limit)
      .first<{ releases: number }>();
    return row && { amount, releases: row.releases };
  }

  /**
   * The call is over: what it cost takes the place of what was set aside for it. When `budget
   * release` gave the holds back while the call ran, its hold is gone already, and what is held
   * now belongs to calls that began after.
   */
  async settle(hold: Hold, cost: number): Promise<void> {
    await this.db
      .prepare(
        `UPDATE ai_month SET spent = spent + ?3,
           held = CASE WHEN releases = ?4 THEN max(0, held - ?2) ELSE held END
         WHERE month = ?1`,
      )
      .bind(this.month, hold.amount, cost, hold.releases)
      .run();
  }
}
