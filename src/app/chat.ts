import type { ChatLine } from "./Assistant";

/** How many lines of the talk this device keeps for an account. */
const KEPT = 40;

const keptAt = (account: number) => `chat-${account}`;

/**
 * The talk with the assistant this device kept for an account, without a question whose
 * answer never came: the window was closed while it was asked.
 */
export function keptChat(account: number | undefined): ChatLine[] {
  if (!account) return [];
  try {
    const lines = JSON.parse(localStorage.getItem(keptAt(account)) ?? "[]") as ChatLine[];
    return lines.at(-1)?.role === "user" ? lines.slice(0, -1) : lines;
  } catch {
    return [];
  }
}

/** Keeps the last lines of the talk on this device, to show them when the app opens again. */
export function keepChat(account: number | undefined, chat: ChatLine[]) {
  if (!account) return;
  try {
    localStorage.setItem(keptAt(account), JSON.stringify(chat.slice(-KEPT)));
  } catch {
    // Storage full or not allowed: the talk is then on the screen only, as it was before.
  }
}
