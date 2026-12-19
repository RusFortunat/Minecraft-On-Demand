// The regular check and its alarms
import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, HOUR, MINUTE } from "../src/config.ts";
import { CONTROL, World } from "./fakes.ts";

test("no alarm in normal use", async () => {
  const world = new World();
  assert.equal(await world.check(), "");
  await world.running();
  for (let i = 0; i < 100; i++) {
    world.laterMinutes(5);
    assert.equal(await world.check(), "");
  }
  await world.send("/stop");
  world.laterMinutes(3);
  assert.equal(await world.check(), "");
  world.aws.instanceAge = undefined;
  world.later(5 * HOUR);
  assert.equal(await world.check(), "");
});

test("alarms ring in the control room only", async () => {
  const world = new World();
  world.aws.backupAge = 9 * DAY;
  await world.check();
  assert.deepEqual(world.sent.map(({ chat, silent }) => [chat, silent]), [[CONTROL, false]]);
  assert.match(world.sent[0].text, /^🚨 ALARM: there has been no good backup/);
});

test("the start alarm is sent once", async () => {
  const world = new World();
  await world.send("/start");
  world.laterMinutes(15);
  assert.equal(await world.check(), "");
  world.laterMinutes(10);
  assert.match(await world.check(), /none is free/);
  world.laterMinutes(5);
  assert.equal(await world.check(), "");
  await world.send("/stop");
  await world.check();
  await world.send("/start");
  world.laterMinutes(21);
  assert.match(await world.check(), /not up/);
});

test("an undelivered alarm is sent again", async () => {
  const world = new World();
  await world.send("/start");
  world.laterMinutes(21);
  world.delivered = false;
  await world.check();
  world.delivered = true;
  assert.match(await world.check(), /not up/);
  assert.equal(await world.check(), "");
});

test("the stop alarm also tries to remove the instance again", async () => {
  const world = new World();
  await world.running();
  world.aws.desired = 0; // stopped by the watchdog, but the instance stays
  assert.equal(await world.check(), "");
  world.aws.capacity = 1;
  world.laterMinutes(11);
  assert.match(await world.check(), /costs money/);
  assert.equal(world.aws.capacity, 0);
});

test("a server started by hand is noticed", async () => {
  const world = new World();
  await world.check();
  world.aws.desired = 1;
  await world.check();
  world.later(21 * MINUTE);
  assert.match(await world.check(), /not up/);
});

test("the runtime alarm", async () => {
  const world = new World();
  await world.running(3);
  world.aws.instanceAge = 15 * HOUR;
  assert.match(await world.check(), /more than 14 hours/);
});

test("the backup alarm", async () => {
  const world = new World();
  world.aws.backupAge = 9 * DAY;
  assert.match(await world.check(), /no good backup/);
  assert.equal(await world.check(), "");
  world.aws.backupAge = HOUR;
  assert.equal(await world.check(), "");
  world.aws.backupAge = undefined;
  world.aws.volumeAge = 2 * DAY;
  assert.equal(await world.check(), ""); // new setup, the first backup is still to come
});
