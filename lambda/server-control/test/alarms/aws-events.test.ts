// Alarms from AWS: a container out of memory (EventBridge), the budget (SNS)
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTROL, World } from "../fakes.ts";

test("a container killed for lack of memory raises an alarm", async () => {
  const world = new World();
  await world.handler(taskStopped([
    { name: "minecraft", exitCode: 137, reason: "OutOfMemoryError: Container killed due to memory usage" },
    { name: "watchdog", exitCode: 143 },
  ]));
  assert.match(world.to(CONTROL), /^🚨 ALARM: the minecraft container ran out of memory and was killed\./);
  assert.match(world.to(CONTROL), /raise task_memory in terraform\.tfvars/);
  assert.equal(world.aws.emails.length, 0);
});

test("a container stopped for another reason is only logged, also with exit code 137", async () => {
  const world = new World();
  await world.handler(taskStopped([{ name: "minecraft", exitCode: 137 }], "Scaling activity initiated by deployment"));
  assert.deepEqual(world.sent, []);
  assert.ok(world.logs.includes("ignored a stopped task: Scaling activity initiated by deployment"));
});

test("the budget raises an alarm in the control room, but no second email", async () => {
  const world = new World();
  await world.handler({ Records: [{ EventSource: "aws:sns", Sns: {
    Subject: "AWS Budgets: minecraft-on-demand-monthly has exceeded your alert threshold",
    Message: "ACTUAL Amount: $26.13\nBudgeted Amount: $25.00",
  } }] });
  assert.match(world.to(CONTROL), /^🚨 ALARM: the AWS costs passed the budget\. Check the AWS Billing console\.\nAWS Budgets: /);
  assert.match(world.to(CONTROL), /ACTUAL Amount: \$26\.13/);
  assert.equal(world.aws.emails.length, 0); // the budget emails through the topic itself
});

// --- Helpers -----------------------------------------------------------------

/** An "ECS Task State Change" event as EventBridge passes it on */
function taskStopped(containers: object[], stoppedReason = "Essential container in task exited") {
  return { source: "aws.ecs", "detail-type": "ECS Task State Change", detail: { lastStatus: "STOPPED", stoppedReason, containers } };
}
