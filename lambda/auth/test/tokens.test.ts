// The authorization server's tokens: codes, refresh tokens and access tokens
import assert from "node:assert/strict";
import { test } from "node:test";
import { JwtType, verifyJwt } from "../../shared/jwt.ts";
import { MINUTE } from "../../shared/time.ts";
import { keyFinder } from "../src/metadata.ts";
import { AuthWorld, BASE, MCP_URL, OWNER, PLAYER, REDIRECT, VERIFIER, claimsOf } from "./fakes.ts";

test("an access token is a JWT for the resource that names who signed in, and no role", async () => {
  const auth = new AuthWorld();
  const { access_token, client_id } = await auth.signIn(PLAYER);
  const header = JSON.parse(Buffer.from(access_token.split(".")[0], "base64url").toString());
  assert.deepEqual([header.alg, header.typ], ["EdDSA", "at+jwt"]);
  const claims = claimsOf(access_token);
  assert.deepEqual([claims.iss, claims.sub, claims.aud, claims.client_id, claims.scope], [BASE, PLAYER, MCP_URL, client_id, "minecraft"]);
  assert.equal(claims.role, undefined);
  // Anybody with the published key can check it.
  assert.ok(await verifyJwt(access_token, JwtType.Access, keyFinder(auth.ctx)));
});

test("a code works once, only with its verifier, its client and within a minute", async () => {
  const auth = new AuthWorld();
  const clientId = await auth.register();
  const code = (await auth.authorizeAs(OWNER, clientId)).searchParams.get("code")!;
  const fields = { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER };
  const error = async (changes: Record<string, string>) => JSON.parse((await auth.tokenRequest({ ...fields, ...changes })).body!).error;
  assert.equal(await error({ code_verifier: "wrong" }), "invalid_grant");
  assert.equal(await error({ client_id: await auth.register([REDIRECT], "Another Client") }), "invalid_grant");
  assert.equal(await error({ resource: "https://other.example.com/mcp" }), "invalid_target");
  assert.equal((await auth.tokenRequest(fields)).statusCode, 200);
  assert.equal(await error({}), "invalid_grant"); // used before

  const late = (await auth.authorizeAs(OWNER, clientId)).searchParams.get("code")!;
  auth.clock.later(MINUTE + 1);
  assert.equal(await error({ code: late }), "invalid_grant");
});

test("a refresh token gives new tokens once; the old one is then refused", async () => {
  const auth = new AuthWorld();
  const tokens = await auth.signIn();
  const fields = { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: tokens.client_id };
  const first = await auth.tokenRequest(fields);
  assert.equal(first.statusCode, 200);
  assert.ok(JSON.parse(first.body!).refresh_token !== tokens.refresh_token);
  assert.equal(JSON.parse((await auth.tokenRequest(fields)).body!).error, "invalid_grant");
});

test("somebody no longer allowed to use the resource can no longer refresh", async () => {
  const tokens = await new AuthWorld().signIn(PLAYER);
  const after = new AuthWorld([OWNER]);
  const answer = await after.tokenRequest({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: tokens.client_id });
  assert.match(JSON.parse(answer.body!).error_description, /may no longer use/);
});

test("its own tokens are not access tokens, and an access token is none of its own", async () => {
  const auth = new AuthWorld();
  const { access_token, refresh_token, client_id } = await auth.signIn();
  assert.equal(await verifyJwt(refresh_token, JwtType.Access, keyFinder(auth.ctx)), undefined);
  assert.equal(await verifyJwt(client_id, JwtType.Access, keyFinder(auth.ctx)), undefined);
  const answer = await auth.tokenRequest({ grant_type: "refresh_token", refresh_token: access_token, client_id });
  assert.equal(JSON.parse(answer.body!).error, "invalid_grant");
});
