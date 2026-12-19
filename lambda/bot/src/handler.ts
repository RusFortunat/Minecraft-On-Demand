/**
 * Telegram bot that starts, stops and watches the Minecraft server.
 *
 * The Lambda is called in these ways, each handled in its own file:
 *   - by Telegram, through the HTTP API, for every command in one of the groups (requests.ts)
 *   - by the watchdog, the boot script and the backup job, which ask it to post a
 *     notification {"notify": "text"} or an alarm {"alarm": "text"} in the control
 *     room, or {"event": "up"} in both groups when the server is ready (messages.ts, alarms.ts)
 *   - by a schedule every few minutes: {"check": true}, to find failures that
 *     nobody else can report, such as an instance that never started (check.ts)
 *   - by EventBridge, when a container ran out of memory (container.ts), or for AWS
 *     sign-ins and root activity from CloudTrail (security.ts)
 *   - by SNS, when the AWS budget is exceeded (budget.ts)
 *   - by `terraform apply`: {"register_webhook": "<its URL>"}, to tell Telegram
 *     where to send the commands (telegram.ts)
 *
 * Only this function can read the bot token.
 */
import { Alarms } from "./alarms.ts";
import { budgetExceeded, type SnsMessage } from "./budget.ts";
import { check } from "./check.ts";
import { MAX_TEXT_LENGTH } from "./config.ts";
import { containerStopped, type TaskStopped } from "./container.ts";
import type { Context } from "./context.ts";
import { notify, serverUp } from "./messages.ts";
import { onTelegram, type HttpRequest } from "./requests.ts";
import { awsActivity, type CloudTrailEvent } from "./security.ts";
import { cameUp, withState } from "./state.ts";
import { registerWebhook } from "./telegram.ts";

/** How AWS marks the events it sends. Facts about AWS, not settings, so they are not in config.ts. */
const AwsEventMark = {
  Ecs: "aws.ecs", // EventBridge "source" of ECS events
  CloudTrail: /via CloudTrail$/, // EventBridge "detail-type": "AWS Console Sign In via CloudTrail", "AWS API Call via CloudTrail"
  Sns: "aws:sns", // "EventSource" of an SNS record
} as const;

/** The ways the Lambda is called. An object instead of an enum, as Node can only strip types. */
export const Call = {
  Telegram: "telegram",
  RegisterWebhook: "registerWebhook",
  Check: "check",
  ServerUp: "serverUp",
  Notify: "notify",
  ReportedAlarm: "reportedAlarm",
  ContainerStopped: "containerStopped",
  AwsActivity: "awsActivity",
  Budget: "budget",
  Unknown: "unknown",
} as const;
export type Call = (typeof Call)[keyof typeof Call];

/** Calls from inside AWS: our own parts, EventBridge and SNS */
export interface InternalEvent {
  register_webhook?: string;
  check?: boolean;
  event?: string;
  notify?: unknown;
  alarm?: unknown;
  source?: string;
  "detail-type"?: string;
  detail?: unknown;
  Records?: { EventSource?: string; Sns?: SnsMessage }[];
}

/** A call with what it carries */
type Classified =
  | { call: typeof Call.Telegram; request: HttpRequest }
  | { call: typeof Call.RegisterWebhook; url: string }
  | { call: typeof Call.Notify | typeof Call.ReportedAlarm; text: string }
  | { call: typeof Call.ContainerStopped; task: TaskStopped }
  | { call: typeof Call.AwsActivity; activity: CloudTrailEvent }
  | { call: typeof Call.Budget; message: SnsMessage }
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
      case Call.ReportedAlarm:
        await Alarms.Reported.raise(ctx, classified.text);
        return null;
      case Call.ContainerStopped:
        await containerStopped(ctx, classified.task);
        return null;
      case Call.AwsActivity:
        await awsActivity(ctx, classified.activity);
        return null;
      case Call.Budget:
        await budgetExceeded(ctx, classified.message);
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
  if (event.alarm) return { call: Call.ReportedAlarm, text: textOf(event.alarm) };
  if (event.notify) return { call: Call.Notify, text: textOf(event.notify) };
  if (event.source === AwsEventMark.Ecs) return { call: Call.ContainerStopped, task: (event.detail ?? {}) as TaskStopped };
  if (AwsEventMark.CloudTrail.test(event["detail-type"] ?? "")) {
    return { call: Call.AwsActivity, activity: (event.detail ?? {}) as CloudTrailEvent };
  }
  const record = event.Records?.[0];
  if (record?.EventSource === AwsEventMark.Sns) return { call: Call.Budget, message: record.Sns ?? {} };
  return { call: Call.Unknown };
}

/** A text from outside, cut to MAX_TEXT_LENGTH */
function textOf(value: unknown): string {
  return String(value).slice(0, MAX_TEXT_LENGTH);
}
