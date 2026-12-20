// The MCP tools: the same rules as the bot's commands, and the owner's tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, MINUTE } from "../../src/config.ts";
import { CONTROL } from "../fakes.ts";
import { McpWorld, PLAYER } from "./fakes.ts";

test("a player starts the server; the control room hears who did it", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn(PLAYER);
  assert.equal((await mcp.call(access_token, "status")).content[0].text, "The server is off.");
  const started = await mcp.call(access_token, "start");
  assert.match(started.content[0].text, /^Starting the server/);
  assert.equal(mcp.world.aws.desired, 1);
  assert.deepEqual(mcp.world.sent.map((s) => [s.chat, s.silent, s.text.split("\n")[0]]), [[CONTROL, true, `MCP, start by ${PLAYER}:`]]);
  mcp.world.laterMinutes(3);
  const status = await mcp.call(access_token, "status");
  assert.equal(status.content[0].text, "The server is starting, since 3 min.");
  assert.equal(status.structuredContent!.status, "starting");
});

test("stop follows the bot's rules: not while somebody plays", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn(PLAYER);
  await mcp.call(access_token, "start");
  mcp.world.aws.instanceAge = 5 * MINUTE;
  mcp.world.players = 2;
  assert.equal((await mcp.call(access_token, "stop")).content[0].text, "Not stopping: 2 players are online.");
  assert.equal(mcp.world.aws.desired, 1);
  mcp.world.players = 0;
  assert.match((await mcp.call(access_token, "stop")).content[0].text, /^Stopping the server/);
  assert.equal(mcp.world.aws.desired, 0);
});

test("players lists who is online", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn(PLAYER);
  assert.match((await mcp.call(access_token, "players")).content[0].text, /^Nobody can play right now/);
  mcp.world.aws.instanceAge = MINUTE;
  mcp.world.players = 2;
  mcp.world.playerNames = ["anna", "bob"];
  const result = await mcp.call(access_token, "players");
  assert.equal(result.content[0].text, "Players online: 2: anna, bob.");
  assert.deepEqual(result.structuredContent, { online: 2, names: ["anna", "bob"] });
});

test("a failed command answers with an error and raises an alarm through the bot", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  mcp.world.aws.setService = async () => {
    throw new Error("AccessDenied");
  };
  const result = await mcp.call(access_token, "start");
  assert.equal(result.isError, true);
  assert.deepEqual(mcp.world.sent.map((s) => [s.chat, s.silent, s.text]),
    [[CONTROL, false, "🚨 ALARM: MCP, start by RusFortunat failed: Error: AccessDenied"]]);
});

test("logs reads the chosen log, as far back and as many lines as asked", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  mcp.world.aws.logLines = ["one", "two", "three"];
  assert.equal((await mcp.call(access_token, "logs", { source: "watchdog", minutes: 30, lines: 2 })).content[0].text, "two\nthree");
  assert.deepEqual(mcp.world.aws.logQueries.at(-1), { prefix: "watchdog", since: mcp.world.aws.now - 30 * MINUTE, lines: 2 });
  await mcp.call(access_token, "logs");
  assert.deepEqual(mcp.world.aws.logQueries.at(-1), { prefix: "minecraft", since: mcp.world.aws.now - 60 * MINUTE, lines: 50 });
});

test("backups lists the snapshots, newest first", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const now = mcp.world.aws.now;
  mcp.world.aws.backups = [
    { id: "snap-old", createdAt: now - 8 * DAY, sizeGiB: 10, check: "ok" },
    { id: "snap-new", createdAt: now - DAY, sizeGiB: 10, check: "damaged: region r.0.0.mca" },
  ];
  const text = (await mcp.call(access_token, "backups")).content[0].text;
  assert.match(text, /^2026-12-20T12:00:00\.000Z  snap-new  10 GiB  check: damaged: region r\.0\.0\.mca\n.*snap-old/);
});

test("costs tells this month's spending, the forecast and the budget", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const result = await mcp.call(access_token, "costs");
  assert.match(result.content[0].text, /^This month so far: 7\.50 USD of the 25\.00 USD budget\. AWS expects 12\.00 USD/);
  assert.deepEqual(result.structuredContent, { actual: 7.5, forecast: 12, limit: 25, unit: "USD" });
});
