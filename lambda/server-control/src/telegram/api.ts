// Calls to the Telegram Bot API. The token is part of every URL, so errors are
// logged by their type only: their text could contain it.
import { Timeout } from "../config.ts";
import type { Context } from "../context.ts";

export interface TelegramAnswer {
  ok: boolean;
  description?: string;
}

/** Calls a Telegram method. Throws only if Telegram cannot be reached. */
export type TelegramApi = (token: string, method: string, body: object, timeoutMs: number) => Promise<TelegramAnswer>;

/** Send a text to one chat, silent: without a sound. Return whether it was delivered. */
export async function sendMessage(ctx: Context, chat: string, text: string, silent: boolean): Promise<boolean> {
  try {
    const token = await ctx.aws.getParameter(ctx.config.tokenParam);
    const body = { chat_id: chat, text, disable_notification: silent };
    const answer = await ctx.telegram(token, "sendMessage", body, Timeout.TelegramMessage);
    if (!answer.ok) ctx.log(`not sent to ${chat}: ${answer.description}`);
    return answer.ok;
  } catch (error) {
    ctx.log(`not sent to ${chat}: ${errorName(error)}`);
    return false;
  }
}

/**
 * Tell Telegram to send the groups' commands to this URL, with the secret.
 * Called by `terraform apply`, which fails if this throws.
 */
export async function registerWebhook(ctx: Context, url: string) {
  const { aws, config } = ctx;
  let answer: TelegramAnswer;
  try {
    answer = await ctx.telegram(await aws.getParameter(config.tokenParam), "setWebhook", {
      url,
      secret_token: await aws.getParameter(config.secretParam),
      allowed_updates: ["message"],
      drop_pending_updates: true,
    }, Timeout.TelegramWebhook);
  } catch (error) {
    throw new Error(`Telegram could not be reached: ${errorName(error)}`);
  }
  if (!answer.ok) throw new Error(`Telegram refused the webhook: ${answer.description}`);
  ctx.log(`webhook registered: ${url}`);
  return { registered: url };
}

/** The real Telegram, for main.ts; the tests use a fake one. */
export async function telegramApi(token: string, method: string, body: object, timeoutMs: number): Promise<TelegramAnswer> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  // Also on errors such as a wrong token, Telegram says why in JSON.
  try {
    return await response.json() as TelegramAnswer;
  } catch {
    return { ok: false, description: `HTTP ${response.status}` };
  }
}

// --- Helpers -----------------------------------------------------------------

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
