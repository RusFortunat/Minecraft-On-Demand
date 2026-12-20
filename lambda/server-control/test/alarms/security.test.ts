// Signs that somebody else may be at work
import assert from "node:assert/strict";
import { test } from "node:test";
import { Alarms } from "../../src/alarms/alarms.ts";
import { HOUR, MINUTE } from "../../src/config.ts";
import { HttpStatus } from "../../src/telegram/requests.ts";
import { CONTROL, World } from "../fakes.ts";

test("a wrong secret raises an alarm, at most once an hour", async () => {
  const world = new World();
  assert.equal(await world.send("/start", { secret: "x" }), HttpStatus.Forbidden);
  assert.match(world.to(CONTROL), /^🚨 ALARM: somebody sent the bot's webhook a request with a wrong secret/);
  world.laterMinutes(30);
  await world.send("/start", { secret: "y" });
  assert.deepEqual(world.sent, []);
  world.laterMinutes(31);
  await world.send("/start", { secret: "z" });
  assert.match(world.to(CONTROL), /wrong secret/);
  assert.equal(world.aws.desired, 0);
});

test("an unknown chat is reported once, with its name", async () => {
  const world = new World();
  await world.send("/start", { chat: "-300", title: "Strangers" });
  assert.match(world.to(CONTROL), /^🚨 ALARM: the bot got a message from the unknown chat "Strangers" \(-300\)/);
  await world.send("/status", { chat: "-300", title: "Strangers" });
  assert.deepEqual(world.sent, []);
  await world.send("/status", { chat: "-400" });
  assert.match(world.to(CONTROL), /unknown chat -400 /);
  assert.equal(world.aws.desired, 0);
});

test("an update without a chat is ignored without an alarm", async () => {
  const world = new World();
  await world.handler({
    requestContext: {}, headers: { "x-telegram-bot-api-secret-token": "S" }, body: JSON.stringify({ edited_message: {} }),
  });
  assert.deepEqual(world.sent, []);
});

test("a root sign-in raises an urgent alarm, then at most one an hour", async () => {
  const world = new World();
  await world.handler(cloudTrail("AWS Console Sign In via CloudTrail", {
    eventName: "ConsoleLogin", userIdentity: { type: "Root" }, sourceIPAddress: "198.51.100.7",
    responseElements: { ConsoleLogin: "Success" }, additionalEventData: { MFAUsed: "Yes" },
  }));
  assert.match(world.to(CONTROL), /^🚨 ALARM: somebody used the AWS root user \(ConsoleLogin\) from 198\.51\.100\.7, MFA: Yes\./);
  assert.equal(world.aws.emails[0].subject, `Minecraft server alarm: ${Alarms.RootActivity.name}`);

  world.sent = [];
  world.laterMinutes(10);
  await world.handler(cloudTrail("AWS API Call via CloudTrail", { eventName: "ListBuckets", userIdentity: { type: "Root" } }));
  assert.deepEqual([world.sent, world.aws.emails.length], [[], 1]);

  world.later(HOUR);
  await world.handler(cloudTrail("AWS API Call via CloudTrail", { eventName: "DeleteTrail", userIdentity: { type: "Root" } }));
  assert.match(world.to(CONTROL), /root user \(DeleteTrail\) from an unknown address\. If it was not you/);
});

test("a failed console sign-in raises an alarm, not by email", async () => {
  const world = new World();
  await world.handler(cloudTrail("AWS Console Sign In via CloudTrail", {
    eventName: "ConsoleLogin", userIdentity: { type: "IAMUser", userName: "ruslan" }, sourceIPAddress: "203.0.113.9",
    responseElements: { ConsoleLogin: "Failure" }, errorMessage: "Failed authentication",
  }));
  assert.match(world.to(CONTROL),
    /^🚨 ALARM: a sign-in to the AWS console failed for ruslan from 203\.0\.113\.9: Failed authentication\./);
  assert.equal(world.aws.emails.length, 0);
});

test("other AWS activity is only logged", async () => {
  const world = new World();
  await world.handler(cloudTrail("AWS Console Sign In via CloudTrail", {
    eventName: "ConsoleLogin", userIdentity: { type: "IAMUser", arn: "arn:aws:iam::1:user/ruslan" },
    responseElements: { ConsoleLogin: "Success" },
  }));
  assert.deepEqual(world.sent, []);
  assert.ok(world.logs.includes("ignored AWS activity: ConsoleLogin by arn:aws:iam::1:user/ruslan"));
  world.later(5 * MINUTE);
});

// --- Helpers -----------------------------------------------------------------

/** An event as EventBridge passes it on from CloudTrail */
function cloudTrail(detailType: string, detail: object) {
  return { source: "aws.signin", "detail-type": detailType, detail };
}
