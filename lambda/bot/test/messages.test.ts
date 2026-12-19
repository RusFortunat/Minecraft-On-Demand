// Who gets which message, and how
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTROL, PLAYERS, World } from "./fakes.ts";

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

test("a notification is silent, in the control room only", async () => {
  const world = new World();
  await world.handler({ notify: "Stopping the server: nobody has been online for 10 minutes." });
  assert.deepEqual(world.sent, [
    { chat: CONTROL, text: "Stopping the server: nobody has been online for 10 minutes.", silent: true },
  ]);
});

test("an alarm rings, in the control room only", async () => {
  const world = new World();
  await world.handler({ alarm: "ALARM: the weekly backup failed." });
  assert.deepEqual(world.sent, [{ chat: CONTROL, text: "🚨 ALARM: the weekly backup failed.", silent: false }]);
});

test("a notification that starts with ALARM is an alarm, as the watchdog still sends them", async () => {
  const world = new World();
  await world.handler({ notify: "ALARM: Minecraft did not come up within 15 minutes. Stopping the server." });
  assert.deepEqual(world.sent.map(({ chat, silent }) => [chat, silent]), [[CONTROL, false]]);
  assert.match(world.sent[0].text, /^🚨 ALARM: Minecraft/);
});

test("without a control room, everything goes to the players' group, once", async () => {
  const world = new World({ controlGroup: "" });
  await world.send("/start");
  await world.handler({ event: "up" });
  await world.handler({ alarm: "ALARM: the weekly backup failed." });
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
  assert.deepEqual(world.sent.map((s) => s.text.length), [1000, 1003]); // "🚨 " is 3 characters long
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
