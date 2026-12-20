// Signs that somebody else may be at work: requests to the webhook that Telegram
// did not send, the bot in an unknown chat, and AWS sign-ins as the root user or
// that failed (from CloudTrail, terraform/modules/alarms).
import { Alarms } from "./alarms.ts";
import type { Context } from "../context.ts";
import { withState } from "../state.ts";

// How CloudTrail names the AWS root user and a failed console sign-in
const ROOT = "Root";
const FAILURE = "Failure";

/** What an AWS activity event says. An object instead of an enum, as Node can only strip types. */
export const Activity = {
  RootActivity: "rootActivity",
  FailedSignIn: "failedSignIn",
  Other: "other",
} as const;
export type Activity = (typeof Activity)[keyof typeof Activity];

/** The part of a CloudTrail event ("AWS Console Sign In" or "AWS API Call via CloudTrail") the bot reads */
export interface CloudTrailEvent {
  eventName?: string;
  userIdentity?: { type?: string; userName?: string; arn?: string };
  sourceIPAddress?: string;
  responseElements?: { ConsoleLogin?: string } | null;
  additionalEventData?: { MFAUsed?: string };
  errorMessage?: string;
}

/** A request to the webhook with a wrong secret. Telegram always sends the right one. */
export async function wrongSecret(ctx: Context) {
  await Alarms.WrongSecret.raiseNowAndThen(ctx, "somebody sent the bot's webhook a request with a wrong secret, "
    + "so somebody other than Telegram knows its address. Nothing was done. "
    + "If it keeps happening, check the bot's logs. This alarm comes at most once an hour.");
}

/** A message from a chat that is neither group: somebody added the bot there. Reported once per chat. */
export async function unknownChat(ctx: Context, chat: string, title: string | undefined) {
  await withState(ctx, async (state) => {
    const reported = state.unknown_chats ?? [];
    if (reported.includes(chat)) return;
    const name = title ? `"${title}" (${chat})` : chat;
    const text = `the bot got a message from the unknown chat ${name} and ignored it. Somebody added it there; `
      + "remove it, or set that chat's ID in terraform.tfvars if it is one of the groups now.";
    if (await Alarms.UnknownChat.raise(ctx, text)) state.unknown_chats = [...reported, chat];
  });
}

/** An AWS sign-in or API call that EventBridge passed on from CloudTrail */
export async function awsActivity(ctx: Context, event: CloudTrailEvent) {
  const from = event.sourceIPAddress ?? "an unknown address";
  switch (classifyActivity(event)) {
    case Activity.RootActivity:
      // A root session makes many calls; one alarm an hour is enough.
      await Alarms.RootActivity.raiseNowAndThen(ctx, `somebody used the AWS root user (${event.eventName}) from ${from}`
        + `${event.eventName === "ConsoleLogin" ? `, MFA: ${event.additionalEventData?.MFAUsed ?? "unknown"}` : ""}. `
        + "If it was not you, change the root password and check the account at once. "
        + "Further root activity within the hour is not reported again.");
      return;
    case Activity.FailedSignIn:
      await Alarms.FailedSignIn.raise(ctx, `a sign-in to the AWS console failed for `
        + `${event.userIdentity?.userName ?? event.userIdentity?.type ?? "an unknown user"} from ${from}: `
        + `${event.errorMessage ?? "no reason given"}. Many of these mean somebody is guessing passwords.`);
      return;
    case Activity.Other:
      ctx.log(`ignored AWS activity: ${event.eventName} by ${event.userIdentity?.arn}`);
      return;
  }
}

// --- Helpers -----------------------------------------------------------------

function classifyActivity(event: CloudTrailEvent): Activity {
  if (event.responseElements?.ConsoleLogin === FAILURE) return Activity.FailedSignIn;
  if (event.userIdentity?.type === ROOT) return Activity.RootActivity;
  return Activity.Other;
}
