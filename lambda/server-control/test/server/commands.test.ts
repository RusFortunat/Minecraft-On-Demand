// /start, /stop and /status
import assert from "node:assert/strict";
import { test } from "node:test";
import { World } from "../fakes.ts";

test("start", async () => {
  const world = new World();
  assert.match(await world.ask("/start@my_bot"), /Starting/);
  assert.deepEqual([world.aws.desired, world.aws.capacity], [1, 1]);
  world.laterMinutes(3);
  assert.match(await world.ask("/start"), /starting, since 3 min/);
});

test("status", async () => {
  const world = new World();
  assert.match(await world.ask("/status"), /is off/);
  await world.running(2);
  assert.match(await world.ask("/status"), /Players online: 2/);
  world.players = null;
  assert.match(await world.ask("/status"), /does not answer/);
});

test("stop", async () => {
  const world = new World();
  await world.running(1);
  assert.match(await world.ask("/stop"), /1 player is online/);
  world.players = null;
  assert.match(await world.ask("/stop"), /can't tell/);
  assert.equal(world.aws.desired, 1);
  world.players = 0;
  assert.match(await world.ask("/stop"), /Stopping/);
  assert.deepEqual([world.aws.desired, world.aws.capacity], [0, 0]);
  assert.match(await world.ask("/stop"), /shutting down/);
});

test("stop while starting", async () => {
  const world = new World();
  await world.send("/start");
  assert.match(await world.ask("/stop"), /Stopping/);
});

test("an AWS error is reported", async () => {
  const world = new World();
  world.aws.setService = async () => { throw new Error("denied"); };
  assert.match(await world.ask("/start"), /went wrong/);
  assert.ok(world.logs.includes("/start failed: Error: denied"));
});
