// The AWS budget passed its limit. AWS Budgets publishes to the alarm topic,
// which emails it, and the bot posts it in the control room (terraform/alarms.tf).
import { Alarms } from "./alarms.ts";
import { MAX_TEXT_LENGTH } from "./config.ts";
import type { Context } from "./context.ts";

/** The part of an SNS message the bot reads */
export interface SnsMessage {
  Subject?: string | null;
  Message?: string;
}

export async function budgetExceeded(ctx: Context, message: SnsMessage) {
  const details = [message.Subject, message.Message].filter(Boolean).join("\n").trim();
  await Alarms.Budget.raise(ctx, `the AWS costs passed the budget. Check the AWS Billing console.\n${details}`
    .slice(0, MAX_TEXT_LENGTH));
}
