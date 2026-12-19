// Reading the settings
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, readConfig, runtimeLimit } from "../src/config.ts";

const ENV = {
  TELEGRAM_PLAYERS_GROUP_ID: "-100", TELEGRAM_CONTROL_GROUP_ID: "", TOKEN_PARAM: "token", SECRET_PARAM: "secret",
  STATE_PARAM: "state", SERVER_ADDRESS: "mc.example.com", MAX_RUNTIME_HOURS: "12", ECS_CLUSTER: "c",
  ECS_SERVICE: "s", ASG_NAME: "a", VOLUME_ID: "vol", BACKUP_NAME: "world", ALARM_TOPIC_ARN: "topic",
};

test("the settings are read from the environment", () => {
  const config = readConfig(ENV);
  assert.equal(config.playersGroup, "-100");
  assert.equal(config.controlGroup, ""); // empty is allowed: no control room
  assert.equal(config.maxRuntimeHours, 12);
  assert.deepEqual(config.aws, { cluster: "c", service: "s", asg: "a", volumeId: "vol", backupName: "world", alarmTopic: "topic" });
});

test("a missing setting fails at once", () => {
  const { ECS_CLUSTER: _, ...env } = ENV;
  assert.throws(() => readConfig(env), /ECS_CLUSTER is not set/);
});

test("the runtime alarm comes two hours after the maximum runtime", () => {
  assert.equal(runtimeLimit(readConfig(ENV)), 14 * HOUR);
});
