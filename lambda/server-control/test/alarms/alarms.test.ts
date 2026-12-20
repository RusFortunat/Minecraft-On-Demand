// How alarms are delivered: urgent ones also by email, repeating ones now and then
import assert from "node:assert/strict";
import { test } from "node:test";
import { Alarms } from "../../src/alarms/alarms.ts";
import { HOUR, MINUTE } from "../../src/config.ts";
import { CONTROL, World } from "../fakes.ts";

test("an urgent alarm rings in the control room and goes by email", async () => {
  const world = new World();
  await world.running(0);
  world.laterMinutes(5);
  await world.check(); // nobody online from now on
  world.later(HOUR + 5 * MINUTE);
  assert.match(await world.check(), /^🚨 ALARM: the server has been running with nobody online for more than 60 minutes/);
  assert.equal(world.aws.emails.length, 1);
  assert.equal(world.aws.emails[0].subject, `Minecraft server alarm: ${Alarms.Idle.name}`);
  assert.match(world.aws.emails[0].text, /^ALARM: the server has been running with nobody online/);
});

test("a normal alarm is not emailed", async () => {
  const world = new World();
  await world.handler({ alarm: "the weekly backup failed." });
  assert.deepEqual([world.sent.length, world.aws.emails.length], [1, 0]);
});

test("an urgent alarm that could only be emailed counts as delivered", async () => {
  const world = new World();
  world.delivered = false; // Telegram is down
  await world.running(0);
  world.laterMinutes(5);
  await world.check();
  world.later(HOUR + 5 * MINUTE);
  await world.check();
  await world.check();
  assert.equal(world.aws.emails.length, 1); // not sent again
});

test("an email that fails is logged, and the alarm still rings", async () => {
  const world = new World();
  world.aws.emailWorks = false;
  await world.running(0);
  world.laterMinutes(5);
  await world.check();
  world.later(HOUR + 5 * MINUTE);
  assert.match(await world.check(), /nobody online/);
  assert.ok(world.logs.some((l) => l.startsWith(`alarm ${Alarms.Idle.name} not emailed`)));
  assert.equal(world.sent.filter((s) => s.chat === CONTROL).length, 1);
});
