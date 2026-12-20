// The authorization server's sign-in: discovery, client registration, consent and GitHub
import assert from "node:assert/strict";
import { test } from "node:test";
import { AuthWorld, BASE, OWNER, PLAYER, REDIRECT } from "./fakes.ts";

test("clients find where and how to sign in, and resource servers the public key", async () => {
  const auth = new AuthWorld();
  const server = JSON.parse((await auth.request("GET", "/.well-known/oauth-authorization-server")).body!);
  assert.equal(server.issuer, BASE);
  assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
  assert.equal(server.client_id_metadata_document_supported, true);
  assert.equal(server.registration_endpoint, `${BASE}/oauth/register`);
  assert.equal(server.jwks_uri, `${BASE}/.well-known/jwks.json`);
  const { keys } = JSON.parse((await auth.request("GET", "/.well-known/jwks.json")).body!);
  assert.equal(keys.length, 1);
  assert.deepEqual([keys[0].kty, keys[0].crv, keys[0].alg], ["OKP", "Ed25519", "EdDSA"]);
  assert.equal(keys[0].d, undefined, "never the private part");
});

test("a browser's preflight gets 204 without a token", async () => {
  const auth = new AuthWorld();
  for (const path of ["/oauth/register", "/oauth/token"]) {
    assert.equal((await auth.request("OPTIONS", path)).statusCode, 204);
  }
});

test("a person allowed to use the resource signs in; the client gets its state and the issuer back", async () => {
  const auth = new AuthWorld();
  const back = await auth.authorizeAs(OWNER);
  assert.equal(`${back.origin}${back.pathname}`, REDIRECT);
  assert.deepEqual([back.searchParams.get("state"), back.searchParams.get("iss")], ["client-state", BASE]);
  const tokens = await auth.signIn(PLAYER);
  assert.ok(tokens.access_token && tokens.refresh_token);
});

test("the consent page names the app, the resource and where it goes back to, escaped", async () => {
  const auth = new AuthWorld();
  const { answer } = await auth.openConsent(await auth.register([REDIRECT], `<script>alert(1)</script>`));
  assert.match(answer.body!, /&#60;script&#62;alert\(1\)&#60;\/script&#62;/);
  assert.ok(!answer.body!.includes("<script>"));
  assert.match(answer.body!, /to the Minecraft server\?/);
  assert.match(answer.body!, /client\.example\.com/);
  assert.match(answer.headers!["content-security-policy"], /frame-ancestors 'none'/);
  assert.match(answer.cookies![0], /^auth_consent=r\d+; Path=\/oauth; .*HttpOnly; Secure; SameSite=Lax/);
});

test("somebody who may not use the resource is turned away, and the owner hears of it", async () => {
  const auth = new AuthWorld();
  const back = await auth.authorizeAs("stranger");
  assert.equal(back.searchParams.get("error"), "access_denied");
  assert.equal(back.searchParams.get("code"), null);
  assert.deepEqual(auth.notices, ["Sign-in: the GitHub user stranger tried to use the Minecraft server and was turned away."]);
});

test("logins are not case-sensitive", async () => {
  const auth = new AuthWorld();
  const back = await auth.authorizeAs(OWNER.toUpperCase());
  assert.ok(back.searchParams.get("code"));
});

test("the consent and the GitHub sign-in only count in the browser that saw the consent page", async () => {
  const auth = new AuthWorld();
  const consent = await auth.openConsent(await auth.register());
  const form = new URLSearchParams({ pending: consent.pending, nonce: consent.nonce, decision: "allow" }).toString();
  // A page elsewhere that submits the form cannot send the cookie along.
  assert.equal((await auth.request("POST", "/oauth/authorize", { body: form })).statusCode, 403);
  const allowed = await auth.request("POST", "/oauth/authorize", { body: form, cookies: [consent.cookie] });
  const state = new URL(allowed.headers!.location).searchParams.get("state")!;
  // Somebody who sends a victim the GitHub link: the victim's browser has no cookie.
  const victim = await auth.request("GET", "/oauth/callback", { query: { code: "github-code", state } });
  assert.equal(victim.statusCode, 403);
  assert.match(victim.body!, /not started in this browser/);
});

test("the GitHub sign-in asks for nothing but the login", async () => {
  const auth = new AuthWorld();
  const consent = await auth.openConsent(await auth.register());
  const allowed = await auth.request("POST", "/oauth/authorize", {
    body: new URLSearchParams({ pending: consent.pending, nonce: consent.nonce, decision: "allow" }).toString(), cookies: [consent.cookie],
  });
  const github = new URL(allowed.headers!.location);
  assert.equal(`${github.origin}${github.pathname}`, "https://github.com/login/oauth/authorize");
  assert.deepEqual([github.searchParams.get("client_id"), github.searchParams.get("scope")], ["gh-client", null]);
  assert.equal(github.searchParams.get("redirect_uri"), `${BASE}/oauth/callback`);
});

test("cancelling goes back to the client with access_denied", async () => {
  const auth = new AuthWorld();
  const consent = await auth.openConsent(await auth.register());
  const answer = await auth.request("POST", "/oauth/authorize", {
    body: new URLSearchParams({ pending: consent.pending, nonce: consent.nonce, decision: "deny" }).toString(), cookies: [consent.cookie],
  });
  assert.equal(new URL(answer.headers!.location).searchParams.get("error"), "access_denied");
});

test("a sign-in that GitHub fails goes back to the client with an error", async () => {
  const auth = new AuthWorld();
  auth.githubWorks = false;
  const back = await auth.authorizeAs(OWNER);
  assert.equal(back.searchParams.get("error"), "server_error");
});

test("a redirect the client did not register is refused with a page, not followed", async () => {
  const auth = new AuthWorld();
  const { answer } = await auth.openConsent(await auth.register(), { redirect_uri: "https://evil.example.com/" });
  assert.equal(answer.statusCode, 400);
  assert.equal(answer.headers!.location, undefined);
  const unknown = await auth.openConsent("made-up-client-id");
  assert.equal(unknown.answer.statusCode, 400);
});

test("PKCE with S256 and a known resource are required", async () => {
  const auth = new AuthWorld();
  const clientId = await auth.register();
  const plain = await auth.openConsent(clientId, { code_challenge_method: "plain" });
  assert.equal(new URL(plain.answer.headers!.location).searchParams.get("error"), "invalid_request");
  const other = await auth.openConsent(clientId, { resource: "https://other.example.com/mcp" });
  assert.equal(new URL(other.answer.headers!.location).searchParams.get("error"), "invalid_target");
});

test("without a resource the only one is meant; with several the client must name one", async () => {
  const withoutResource = { resource: undefined as unknown as string };
  const single = new AuthWorld();
  assert.equal((await single.openConsent(await single.register(), withoutResource)).answer.statusCode, 200);
  const several = new AuthWorld([OWNER], undefined, [{ url: `${BASE}/other`, name: "Other", scope: "other", users: [OWNER] }]);
  const unnamed = await several.openConsent(await several.register(), withoutResource);
  assert.equal(new URL(unnamed.answer.headers!.location).searchParams.get("error"), "invalid_target");
});

test("registration accepts https, this computer and app schemes, and nothing else", async () => {
  const auth = new AuthWorld();
  const status = async (uris: string[]) => (await auth.request("POST", "/oauth/register", { body: JSON.stringify({ redirect_uris: uris }) })).statusCode;
  assert.equal(await status(["https://claude.ai/api/mcp/auth_callback"]), 201);
  assert.equal(await status(["http://localhost:33418/callback", "http://127.0.0.1:5000/cb"]), 201);
  assert.equal(await status(["cursor://anysphere.cursor-retrieval/oauth/callback"]), 201);
  for (const bad of ["http://evil.example.com/cb", "javascript:alert(1)", "data:text/html,x", "https://a.example.com/#x"]) {
    assert.equal(await status([bad]), 400, bad);
  }
  assert.equal(await status([]), 400);
});

test("a client named by a metadata document is fetched and checked", async () => {
  const auth = new AuthWorld();
  const url = "https://app.example.com/oauth/client.json";
  auth.documents.set(url, JSON.stringify({ client_id: url, client_name: "Example App", redirect_uris: [REDIRECT] }));
  const { answer } = await auth.openConsent(url);
  assert.equal(answer.statusCode, 200);
  assert.match(answer.body!, /Example App/);

  const liar = "https://liar.example.com/client.json";
  auth.documents.set(liar, JSON.stringify({ client_id: "https://other.example.com/x", redirect_uris: [REDIRECT] }));
  assert.equal((await auth.openConsent(liar)).answer.statusCode, 400);

  const internal = "https://169.254.169.254/latest";
  assert.equal((await auth.openConsent(internal)).answer.statusCode, 400);
  assert.ok(!auth.fetched.includes(internal));
});
