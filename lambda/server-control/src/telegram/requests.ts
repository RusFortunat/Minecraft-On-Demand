// Requests from the internet, which Telegram sends for every command. Trust
// nothing before the checks.
import { createHash, timingSafeEqual } from "node:crypto";
import { Alarms } from "../alarms/alarms.ts";
import { findCommand } from "../server/commands.ts";
import { COMMAND_MAX_AGE, MS_PER_SECOND, Timeout } from "../config.ts";
import type { Context } from "../context.ts";
import { answer, groups } from "./messages.ts";
import { Outcome, runCommand } from "../server/server.ts";
import { unknownChat, wrongSecret } from "../alarms/security.ts";

/** The HTTP status codes the bot answers with. An object instead of an enum, as Node can only strip types. */
export const HttpStatus = {
  Ok: 200,
  Forbidden: 403,
} as const;

/** A request from the HTTP API (payload format 2.0, headers in lower case) */
export interface HttpRequest {
  requestContext: unknown;
  headers?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
}

interface Message {
  chat?: { id?: number | string; title?: string };
  from?: { username?: string; first_name?: string };
  text?: string;
  date?: number;
}

export async function onTelegram(ctx: Context, request: HttpRequest) {
  const secret = request.headers?.["x-telegram-bot-api-secret-token"] ?? "";
  if (!sameSecret(secret, await ctx.aws.getParameter(ctx.config.secretParam))) {
    await wrongSecret(ctx);
    return { statusCode: HttpStatus.Forbidden };
  }

  // From here on always answer OK, or Telegram sends the command again.
  const done = { statusCode: HttpStatus.Ok };
  const message = readMessage(request);
  if (!message) {
    ctx.log("ignored a request that is not JSON");
    return done;
  }
  if (message.chat?.id === undefined) return done; // an update without a chat, such as an edit
  const chat = String(message.chat.id);
  if (!groups(ctx).includes(chat)) {
    ctx.log(`ignored a message from chat ${chat}`);
    await unknownChat(ctx, chat, message.chat.title);
    return done;
  }
  const command = findCommand(message.text ?? "");
  const now = ctx.now();
  if (!command || now - (message.date ?? 0) > COMMAND_MAX_AGE) return done;

  // Whatever happens, Telegram gets OK: an error code would make it send the command again.
  const who = sender(message);
  const name = `/${command}`;
  const result = await runCommand(ctx, command, now);
  switch (result.outcome) {
    case Outcome.Done:
      await answer(ctx, chat, name, who, result.answer);
      break;
    case Outcome.Failed:
      ctx.log(`${name} failed: ${result.error}`);
      await Promise.all([
        answer(ctx, chat, name, who, "Something went wrong. /status shows the current state."),
        Alarms.CommandFailed.raise(ctx, `${name} by ${who} failed: ${result.error}`),
      ]);
      break;
    case Outcome.TimedOut:
      ctx.log(`${name} did not finish within ${Timeout.Command} ms`);
      await Promise.all([
        answer(ctx, chat, name, who, "This is taking longer than usual. Send /status in a minute to see where it is."),
        Alarms.CommandTimedOut.raise(ctx, `${name} by ${who} did not finish within ${Timeout.Command / MS_PER_SECOND} seconds. `
          + "AWS may be slow or unreachable; /status shows whether it went through."),
      ]);
      break;
  }
  return done;
}

// --- Helpers -----------------------------------------------------------------

function readMessage(request: HttpRequest): Message | undefined {
  try {
    const body = request.isBase64Encoded ? Buffer.from(request.body ?? "", "base64").toString() : request.body;
    return JSON.parse(body || "{}").message ?? {};
  } catch {
    return undefined;
  }
}

/** Compare in constant time, so that the answer's timing gives nothing away */
function sameSecret(a: string, b: string): boolean {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}

function sender(message: Message): string {
  const from = message.from;
  return from?.username ? `@${from.username}` : (from?.first_name ?? "somebody");
}
