// Connecting Telegram, done by terraform apply
import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpStatus } from "../../src/telegram/requests.ts";
import { World } from "../fakes.ts";

test("the webhook is registered with the secret", async () => {
  const world = new World();
  assert.deepEqual(await register(world), { registered: "https://api.example.com/telegram" });
  const [call] = world.telegramCalls;
  assert.deepEqual([call.token, call.method], ["T", "setWebhook"]);
  assert.deepEqual([call.body.url, call.body.secret_token], ["https://api.example.com/telegram", "S"]);
});

test("a refused webhook fails the apply", async () => {
  const world = new World();
  world.telegramAnswer = { ok: false, description: "Unauthorized" };
  await assert.rejects(register(world), /refused the webhook: Unauthorized/);
});

test("an unreachable Telegram fails the apply, without the token", async () => {
  const world = new World();
  world.telegramAnswer = new TypeError("https://api.telegram.org/botT/setWebhook timed out");
  await assert.rejects(register(world), (error: Error) => {
    assert.equal(error.message, "Telegram could not be reached: TypeError");
    return true;
  });
});

test("a web request cannot register a webhook", async () => {
  const world = new World();
  const result = await world.handler({ requestContext: {}, headers: {}, register_webhook: "https://evil" } as never);
  assert.deepEqual(result, { statusCode: HttpStatus.Forbidden });
  assert.ok(!world.telegramCalls.some((c) => c.method === "setWebhook"));
});

// --- Helpers -----------------------------------------------------------------

function register(world: World) {
  return world.handler({ register_webhook: "https://api.example.com/telegram" });
}
