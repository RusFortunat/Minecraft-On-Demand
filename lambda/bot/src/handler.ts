/**
 * Telegram bot that starts, stops and watches the Minecraft server.
 *
 * The Lambda is called in four ways, each handled in its own file:
 *   - by Telegram, through the HTTP API, for every command in one of the groups (requests.ts)
 *   - by the watchdog, the boot script and the backup job, which ask it to post a
 *     notification {"notify": "text"} or an alarm {"alarm": "text"} in the control
 *     room, or {"event": "up"} in both groups when the server is ready (messages.ts)
 *   - by a schedule every few minutes: {"check": true}, to find failures that
 *     nobody else can report, such as an instance that never started (check.ts)
 *   - by `terraform apply`: {"register_webhook": "<its URL>"}, to tell Telegram
 *     where to send the commands (telegram.ts)
 *
 * Only this function can read the bot token.
 */
import { ALARM } from "./alarms.ts";
import { check } from "./check.ts";
import { MAX_TEXT_LENGTH } from "./config.ts";
import type { Context } from "./context.ts";
import { alarm, notify, serverUp } from "./messages.ts";
import { onTelegram, type HttpRequest } from "./requests.ts";
import { cameUp, withState } from "./state.ts";
import { registerWebhook } from "./telegram.ts";

/** The ways the Lambda is called. An object instead of an enum, as Node can only strip types. */
export const Call = {
  Telegram: "telegram",
  RegisterWebhook: "registerWebhook",
  Check: "check",
  ServerUp: "serverUp",
  Notify: "notify",
  Alarm: "alarm",
  Unknown: "unknown",
} as const;
export type Call = (typeof Call)[keyof typeof Call];

export interface InternalEvent {
  register_webhook?: string;
  check?: boolean;
  event?: string;
  notify?: unknown;
  alarm?: unknown;
}

/** A call with what it carries */
type Classified =
  | { call: typeof Call.Telegram; request: HttpRequest }
  | { call: typeof Call.RegisterWebhook; url: string }
  | { call: typeof Call.Notify | typeof Call.Alarm; text: string }
  | { call: typeof Call.Check | typeof Call.ServerUp | typeof Call.Unknown };

export function createHandler(ctx: Context) {
  return async function handler(event: HttpRequest | InternalEvent) {
    const classified = classify(event);
    switch (classified.call) {
      case Call.Telegram:
        return onTelegram(ctx, classified.request);
      case Call.RegisterWebhook:
        return registerWebhook(ctx, classified.url);
      case Call.Check:
        await check(ctx);
        return null;
      case Call.ServerUp:
        await serverUp(ctx);
        await withState(ctx, async (state) => cameUp(state, ctx.now()));
        return null;
      case Call.Notify:
        await notify(ctx, classified.text);
        return null;
      case Call.Alarm:
        await alarm(ctx, classified.text);
        return null;
      case Call.Unknown:
        ctx.log(`ignored an unknown call: ${Object.keys(event).join(", ")}`);
        return null;
    }
  };
}

/**
 * Which call an event is. Requests from the internet always arrive wrapped by the
 * HTTP API, so they are recognized first and cannot pretend to be an internal call.
 */
export function classify(event: HttpRequest | InternalEvent): Classified {
  if ("requestContext" in event) return { call: Call.Telegram, request: event };
  if (event.register_webhook) return { call: Call.RegisterWebhook, url: event.register_webhook };
  if (event.check) return { call: Call.Check };
  if (event.event === "up") return { call: Call.ServerUp };
  if (event.alarm) return { call: Call.Alarm, text: textOf(event.alarm) };
  // Until the watchdog and the boot scripts send {"alarm"}, their alarms come as
  // notifications that start with ALARM.
  if (event.notify) {
    const text = textOf(event.notify);
    return { call: text.startsWith(ALARM) ? Call.Alarm : Call.Notify, text };
  }
  return { call: Call.Unknown };
}

/** A text from outside, cut to MAX_TEXT_LENGTH */
function textOf(value: unknown): string {
  return String(value).slice(0, MAX_TEXT_LENGTH);
}
