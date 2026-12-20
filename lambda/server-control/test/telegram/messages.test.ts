// Who gets which message, and how
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTROL, PLAYERS, World } from "../fakes.ts";

test("an answer rings in the players' group, with a silent copy in the control room", async () => {
  const world = new World();
  await world.send("/start");
  assert.deepEqual(world.sent.map(({ chat, silent }) => [chat, silent]), [[PLAYERS, false], [CONTROL, true]]);
  assert.match(world.to(PLAYERS), /^Starting/);
  assert.match(world.to(CONTROL), /^Players' group, \/start by @anna:\nStarting/);
  await world.send("/status", { from: { first_name: "Ben" } as never });
  assert.match(world.to(CONTROL), /\/status by Ben:/);
});

test("an answer in the control room stays there and rings", async () => {
  const world = new World();
  await world.send("/status", { chat: CONTROL });
  assert.deepEqual(world.sent.map(({ chat, silent }) => [chat, silent]), [[CONTROL, false]]);
});

test("the server being up rings for the players, and is silent in the control room", async () => {
  const world = new World();
  await world.handler({ event: "up" });
  assert.deepEqual(world.sent, [
    { chat: PLAYERS, text: "The server is up: mc.example.com", silent: false },
    { chat: CONTROL, text: "The server is up: mc.example.com", silent: true },
  ]);
});

test("the instance being removed is silent, in the control room only", async () => {
  const world = new World();
  await world.handler({
    source: "aws.autoscaling",
    "detail-type": "EC2 Instance Terminate Successful",
    detail: { AutoScalingGroupName: "a", EC2InstanceId: "i-1" },
  });
  assert.deepEqual(world.sent, [{ chat: CONTROL, text: "The server is off: its instance is removed.", silent: true }]);
});

test("a notification is silent, in the control room only", async () => {
  const world = new World();
  await world.handler({ notify: "Stopping the server: nobody has been online for 10 minutes." });
  assert.deepEqual(world.sent, [
    { chat: CONTROL, text: "Stopping the server: nobody has been online for 10 minutes.", silent: true },
  ]);
});

test("an alarm from the watchdog, the boot script or the backup job rings, in the control room only", async () => {
  const world = new World();
  await world.handler({ alarm: "the weekly backup failed." });
  assert.deepEqual(world.sent, [{ chat: CONTROL, text: "🚨 ALARM: the weekly backup failed.", silent: false }]);
});

test("a notification stays a notification, whatever its text", async () => {
  const world = new World();
  await world.handler({ notify: "ALARM: something" });
  assert.deepEqual(world.sent, [{ chat: CONTROL, text: "ALARM: something", silent: true }]);
});

test("without a control room, everything goes to the players' group, once", async () => {
  const world = new World({ controlGroup: "" });
  await world.send("/start");
  await world.handler({ event: "up" });
  await world.handler({ alarm: "the weekly backup failed." });
  assert.deepEqual(world.sent.map(({ chat }) => chat), [PLAYERS, PLAYERS, PLAYERS]);
});

test("with the same group twice, messages are not doubled", async () => {
  const world = new World({ controlGroup: PLAYERS });
  await world.send("/start");
  await world.handler({ event: "up" });
  assert.equal(world.sent.length, 2);
});

test("a long text is cut", async () => {
  const world = new World();
  await world.handler({ notify: "x".repeat(5000) });
  await world.handler({ alarm: "x".repeat(5000) });
  assert.deepEqual(world.sent.map((s) => s.text.length), [1000, 1010]); // "🚨 ALARM: " is 10 characters long
});

test("an unknown call is logged and ignored", async () => {
  const world = new World();
  await world.handler({ hello: 1 } as never);
  assert.deepEqual(world.sent, []);
  assert.ok(world.logs.includes("ignored an unknown call: hello"));
});

test("an undelivered message is logged, without the token", async () => {
  const world = new World();
  world.delivered = false;
  await world.send("/status");
  assert.ok(world.logs.includes(`not sent to ${PLAYERS}: Bad Request`));
});
