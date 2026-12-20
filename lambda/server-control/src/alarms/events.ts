// AWS events that become alarms (terraform/modules/alarms):
//   - ECS: a stopped task of our cluster with a container that ran out of memory
//   - SNS: the AWS budget passed its limit. AWS Budgets publishes to the alarm
//     topic, which emails it, and the bot posts it in the control room.
import { Alarms } from "./alarms.ts";
import { MAX_TEXT_LENGTH } from "../config.ts";
import type { Context } from "../context.ts";

// How ECS starts a container's reason when the kernel killed it for lack of memory.
// Not exit code 137 alone: a normal stop that takes too long ends with it too.
const OUT_OF_MEMORY = "OutOfMemoryError";

/** The part of an "ECS Task State Change" event the bot reads */
export interface TaskStopped {
  stoppedReason?: string;
  containers?: { name?: string; reason?: string }[];
}

/** The part of an SNS message the bot reads */
export interface SnsMessage {
  Subject?: string | null;
  Message?: string;
}

export async function containerStopped(ctx: Context, task: TaskStopped) {
  const killed = (task.containers ?? []).filter((c) => c.reason?.startsWith(OUT_OF_MEMORY));
  if (killed.length === 0) {
    ctx.log(`ignored a stopped task: ${task.stoppedReason}`);
    return;
  }
  const names = killed.map((c) => c.name).join(" and ");
  await Alarms.OutOfMemory.raise(ctx, `the ${names} container ran out of memory and was killed. `
    + "Whatever Minecraft had not saved yet is lost; ECS starts the server again by itself. "
    + "If it happens again, raise task_memory in terraform.tfvars.");
}

export async function budgetExceeded(ctx: Context, message: SnsMessage) {
  const details = [message.Subject, message.Message].filter(Boolean).join("\n").trim();
  await Alarms.Budget.raise(ctx, `the AWS costs passed the budget. Check the AWS Billing console.\n${details}`
    .slice(0, MAX_TEXT_LENGTH));
}
