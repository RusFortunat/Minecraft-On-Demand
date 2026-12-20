// The regular check and its alarms
import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, HOUR, MINUTE } from "../../src/config.ts";
import { CONTROL, World } from "../fakes.ts";

test("no alarm in normal use", async () => {
  const world = new World();
  assert.equal(await world.check(), "");
  await world.running(2);
  for (let i = 0; i < 100; i++) {
    world.laterMinutes(5);
    assert.equal(await world.check(), "");
  }
  world.players = 0; // everybody left
  for (let i = 0; i < 6; i++) {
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

test("the idle alarm comes after an hour with nobody online, and only while nobody is", async () => {
  const world = new World();
  await world.running(1);
  world.players = 0;
  world.laterMinutes(5);
  await world.check(); // empty from now on
  world.laterMinutes(55);
  assert.equal(await world.check(), "");
  world.players = 1; // somebody came back
  world.laterMinutes(10);
  assert.equal(await world.check(), "");
  world.players = 0;
  world.laterMinutes(5);
  await world.check();
  world.laterMinutes(61);
  assert.match(await world.check(), /nobody online for more than 60 minutes/);
});

test("the idle alarm does not count while the server does not answer", async () => {
  const world = new World();
  await world.running(0);
  world.players = null;
  for (let i = 0; i < 20; i++) {
    world.laterMinutes(5);
    assert.ok(!(await world.check()).includes("nobody online"));
  }
  assert.equal(world.aws.state.empty_since, undefined);
});

test("the stop alarm is urgent: it also goes by email", async () => {
  const world = new World();
  await world.running();
  world.aws.desired = 0;
  await world.check();
  world.laterMinutes(11);
  await world.check();
  assert.match(world.aws.emails[0]?.text ?? "", /still exists and costs money/);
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
