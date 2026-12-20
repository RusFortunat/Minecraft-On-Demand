// A command that fails or hangs: an answer in its group, an alarm in the control room
import assert from "node:assert/strict";
import { test } from "node:test";
import { Timeout } from "../../src/config.ts";
import { HttpStatus } from "../../src/telegram/requests.ts";
import { CONTROL, PLAYERS, World } from "../fakes.ts";

test("a failed command is answered and raises an alarm", async () => {
  const world = new World();
  world.aws.setService = async () => { throw new Error("AccessDeniedException: not allowed"); };
  assert.equal(await world.send("/start"), HttpStatus.Ok);
  assert.match(world.to(PLAYERS), /^Something went wrong/);
  const alarm = world.sent.find((s) => s.chat === CONTROL && !s.silent);
  assert.equal(alarm?.text, "🚨 ALARM: /start by @anna failed: Error: AccessDeniedException: not allowed");
  assert.ok(world.logs.includes("/start failed: Error: AccessDeniedException: not allowed"));
});

test("a command that hangs is answered after the deadline and raises an alarm", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const world = new World();
  world.aws.setService = () => new Promise(() => {}); // AWS never answers
  const sending = world.send("/start");
  await settle(); // until the bot waits for the deadline
  t.mock.timers.tick(Timeout.Command);
  assert.equal(await sending, HttpStatus.Ok);
  assert.match(world.to(PLAYERS), /^This is taking longer than usual/);
  const alarm = world.sent.find((s) => s.chat === CONTROL && !s.silent);
  assert.match(alarm?.text ?? "", /^🚨 ALARM: \/start by @anna did not finish within 12 seconds/);
});

test("a command in the control room that fails gives the answer and the alarm there", async () => {
  const world = new World();
  world.aws.serviceDesired = async () => { throw new Error("boom"); };
  await world.send("/status", { chat: CONTROL });
  assert.deepEqual(world.sent.map(({ chat, silent }) => [chat, silent]), [[CONTROL, false], [CONTROL, false]]);
});

test("the deadline does not cut a normal command short", async () => {
  const world = new World();
  assert.match(await world.ask("/start"), /^Starting/);
  assert.ok(!world.sent.some((s) => s.text.includes("ALARM")));
});

// --- Helpers -----------------------------------------------------------------

/** Let all pending promises run, with a real (not mocked) event loop turn */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
