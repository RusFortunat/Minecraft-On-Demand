// MCP over HTTP: access, both protocol eras, headers and errors
import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { HOUR } from "../../src/config.ts";
import { Role } from "../../src/mcp/config.ts";
import { BASE, McpWorld, OWNER, PLAYER, accessToken } from "./fakes.ts";

test("without a token the client is told where to sign in", async () => {
  const mcp = new McpWorld();
  const { answer } = await mcp.rpc(undefined, "tools/list");
  assert.equal(answer.statusCode, 401);
  assert.equal(answer.headers!["www-authenticate"],
    `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp", scope="minecraft"`);
});

test("the server finds where to sign in", async () => {
  const mcp = new McpWorld();
  for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
    const resource = JSON.parse((await mcp.request("GET", path)).body!);
    assert.deepEqual([resource.resource, resource.authorization_servers], [`${BASE}/mcp`, [BASE]]);
  }
});

test("a wrong, changed or expired token is refused as invalid", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const [head, body, signature] = access_token.split(".");
  const changed = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), sub: "someone-else" }))
    .toString("base64url");
  for (const token of ["nonsense", `${head}.${changed}.${signature}`]) {
    const { answer } = await mcp.rpc(token, "tools/list");
    assert.equal(answer.statusCode, 401);
    assert.match(answer.headers!["www-authenticate"], /error="invalid_token"/);
  }
  assert.equal((await mcp.rpc(access_token, "tools/list")).answer.statusCode, 200);
  mcp.world.later(HOUR);
  assert.equal((await mcp.rpc(access_token, "tools/list")).answer.statusCode, 401);
});

test("somebody removed from mcp_users is out at once, also with a valid token", async () => {
  const { access_token } = await new McpWorld().signIn(PLAYER);
  const after = new McpWorld({ [OWNER]: Role.Owner });
  assert.equal((await after.rpc(access_token, "tools/list")).answer.statusCode, 401);
});

test("a token signed with another key, for another resource or from another issuer is refused", async () => {
  const mcp = new McpWorld();
  const valid = { sub: OWNER, exp: mcp.world.aws.now + HOUR };
  const status = async (token: string) => (await mcp.rpc(token, "tools/list")).answer.statusCode;
  assert.equal(await status(accessToken(valid)), 200);
  assert.equal(await status(accessToken(valid, generateKeyPairSync("ed25519").privateKey)), 401);
  assert.equal(await status(accessToken({ ...valid, aud: `${BASE}/other` })), 401);
  assert.equal(await status(accessToken({ ...valid, iss: "https://other.example.com" })), 401);
});

test("the public keys are fetched once, and again only for a key not seen, at most once a minute", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  await mcp.rpc(access_token, "tools/list");
  await mcp.rpc(access_token, "tools/list");
  assert.equal(mcp.jwksFetches, 1);
  const unknown = accessToken({ sub: OWNER, exp: mcp.world.aws.now + HOUR }, generateKeyPairSync("ed25519").privateKey);
  await mcp.rpc(unknown, "tools/list");
  await mcp.rpc(unknown, "tools/list");
  assert.equal(mcp.jwksFetches, 1, "not again within a minute");
});

test("a token for this server's sign-in pages is not an access token", async () => {
  const mcp = new McpWorld();
  const { refresh_token } = await mcp.signIn();
  assert.equal((await mcp.rpc(refresh_token, "tools/list")).answer.statusCode, 401);
});

test("only POST: no streams and no sessions", async () => {
  const mcp = new McpWorld();
  for (const httpMethod of ["GET", "DELETE"]) {
    const answer = await mcp.request(httpMethod, "/mcp");
    assert.deepEqual([answer.statusCode, answer.headers!.allow], [405, "POST"]);
  }
});

test("any web page may call, but only with the token of somebody in mcp_users", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const fromPage = { headers: { origin: "https://some-ai-client.example.com" } };
  assert.equal((await mcp.rpc(undefined, "tools/list", {}, fromPage)).answer.statusCode, 401);
  assert.equal((await mcp.rpc(access_token, "tools/list", {}, fromPage)).answer.statusCode, 200);
});

test("a browser's preflight gets 204, without a token", async () => {
  const mcp = new McpWorld();
  assert.equal((await mcp.request("OPTIONS", "/mcp")).statusCode, 204);
});

test("a 2026-07-28 client discovers the server without initialize", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const { body } = await mcp.rpc(access_token, "server/discover");
  assert.equal(body.result.resultType, "complete");
  assert.deepEqual(body.result.supportedVersions, ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"]);
  assert.deepEqual(body.result.capabilities, { tools: {} });
  assert.equal(body.result._meta["io.modelcontextprotocol/serverInfo"].name, "minecraft-on-demand");
});

test("an older client initializes and gets the version it asked for, or the newest older one", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const init = async (version: string) => (await mcp.rpc(access_token, "initialize",
    { protocolVersion: version, capabilities: {}, clientInfo: { name: "c", version: "1" } }, { version: "2025-06-18" })).body.result;
  const result = await init("2025-06-18");
  assert.equal(result.protocolVersion, "2025-06-18");
  assert.deepEqual(result.capabilities, { tools: {} });
  assert.equal(result.serverInfo.name, "minecraft-on-demand");
  assert.equal(result.resultType, undefined);
  assert.equal((await init("2024-11-05")).protocolVersion, "2025-11-25");
});

test("a notification is accepted without an answer", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const { answer } = await mcp.rpc(access_token, "notifications/initialized", {}, { version: "2025-11-25", notification: true });
  assert.deepEqual([answer.statusCode, answer.body], [202, undefined]);
});

test("an older client without the version header is taken for 2025-03-26", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const answer = await mcp.request("POST", "/mcp", {
    headers: { authorization: `Bearer ${access_token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }),
  });
  assert.equal(JSON.parse(answer.body!).result.tools.length, 7);
});

test("headers that do not match the body, and unknown versions, are refused", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const mismatch = await mcp.rpc(access_token, "tools/list", {}, { headers: { "mcp-method": "tools/call" } });
  assert.deepEqual([mismatch.answer.statusCode, mismatch.body.error.code], [400, -32020]);
  const name = await mcp.rpc(access_token, "tools/call", { name: "status" }, { headers: { "mcp-name": "start" } });
  assert.deepEqual([name.answer.statusCode, name.body.error.code], [400, -32020]);
  const encoded = await mcp.rpc(access_token, "tools/call", { name: "status" },
    { headers: { "mcp-name": `=?base64?${Buffer.from("status").toString("base64")}?=` } });
  assert.equal(encoded.answer.statusCode, 200);
  const unknown = await mcp.rpc(access_token, "tools/list", {}, { version: "1999-01-01" });
  assert.deepEqual([unknown.answer.statusCode, unknown.body.error.code], [400, -32022]);
  assert.ok(unknown.body.error.data.supported.includes("2026-07-28"));
});

test("an unknown method is not found", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const { answer, body } = await mcp.rpc(access_token, "resources/list");
  assert.deepEqual([answer.statusCode, body.error.code], [404, -32601]);
});

test("each role sees its own tools; another role's tool is unknown", async () => {
  const mcp = new McpWorld();
  const names = async (login: string) => {
    const { access_token } = await mcp.signIn(login);
    return (await mcp.rpc(access_token, "tools/list")).body.result.tools.map((t: { name: string }) => t.name);
  };
  assert.deepEqual(await names(OWNER), ["status", "players", "start", "stop", "logs", "backups", "costs"]);
  assert.deepEqual(await names(PLAYER), ["status", "players", "start", "stop"]);
  const { access_token } = await mcp.signIn(PLAYER);
  await assert.rejects(mcp.call(access_token, "logs"), /unknown tool logs/);
});

test("tool arguments are checked against the tool's schema", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  await assert.rejects(mcp.call(access_token, "logs", { lines: 5000 }), /lines must be between 1 and 200/);
  await assert.rejects(mcp.call(access_token, "logs", { source: "secrets" }), /source must be one of minecraft, watchdog/);
  await assert.rejects(mcp.call(access_token, "status", { force: true }), /unknown argument force/);
});

test("a request that is not one JSON-RPC message is refused", async () => {
  const mcp = new McpWorld();
  const { access_token } = await mcp.signIn();
  const send = (body: string) => mcp.request("POST", "/mcp", { headers: { authorization: `Bearer ${access_token}` }, body });
  assert.equal(JSON.parse((await send("{")).body!).error.code, -32700);
  assert.equal(JSON.parse((await send("[]")).body!).error.code, -32600);
});
