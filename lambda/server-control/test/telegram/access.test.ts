// Who may use the bot
import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpStatus } from "../../src/telegram/requests.ts";
import { CONTROL, World } from "../fakes.ts";

test("a wrong secret is rejected", async () => {
  const world = new World();
  assert.equal(await world.send("/start", { secret: "x" }), HttpStatus.Forbidden);
  assert.equal(await world.send("/start", { secret: "" }), HttpStatus.Forbidden);
  assert.deepEqual([world.aws.desired, world.sent], [0, []]);
});

test("other chats, old commands and chatter are ignored", async () => {
  const world = new World();
  assert.equal(await world.send("/start", { chat: "5" }), HttpStatus.Ok);
  assert.ok(world.logs.includes("ignored a message from chat 5"));
  assert.equal(await world.send("/start", { age: 3600 }), HttpStatus.Ok);
  assert.equal(await world.send("hello"), HttpStatus.Ok);
  assert.equal(await world.send(""), HttpStatus.Ok);
  assert.equal(await world.send("/toString"), HttpStatus.Ok);
  assert.deepEqual([world.aws.desired, world.sent], [0, []]);
});

test("both groups may use the bot", async () => {
  const world = new World();
  assert.match(await world.ask("/start", CONTROL), /Starting/);
  assert.equal(world.aws.desired, 1);
});

test("without any group the bot ignores everything", async () => {
  const world = new World({ playersGroup: "", controlGroup: "" });
  assert.equal(await world.send("/start"), HttpStatus.Ok);
  await world.handler({ notify: "hi" });
  assert.deepEqual([world.aws.desired, world.sent], [0, []]);
  assert.ok(world.logs.includes("not sent: no Telegram group is configured"));
});

test("a request that is not JSON is ignored", async () => {
  const world = new World();
  const result = await world.handler({ requestContext: {}, headers: { "x-telegram-bot-api-secret-token": "S" }, body: "{" });
  assert.deepEqual(result, { statusCode: HttpStatus.Ok });
});

test("a web request cannot imitate internal calls", async () => {
  const world = new World();
  const result = await world.handler({ requestContext: {}, headers: {}, notify: "hi", event: "up" } as never);
  assert.deepEqual(result, { statusCode: HttpStatus.Forbidden });
  assert.ok(!world.sent.some((s) => s.text === "hi" || s.text.startsWith("The server is up")));
});
