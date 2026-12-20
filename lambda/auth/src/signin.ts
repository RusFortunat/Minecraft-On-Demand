// The sign-in in the browser (docs/authorization.md has the whole flow):
//
//   1. GET  /oauth/authorize   the client sends the browser here; the consent page
//   2. POST /oauth/authorize   the person agrees; off to GitHub to sign in
//   3. GET  /oauth/callback    GitHub sends the browser back; the login is checked
//                              against the resource's users, and the client gets a
//                              one-time code to trade at the token endpoint (token.ts)
//
// The server stores nothing in between: the pending token carries the sign-in.
import { HttpStatus, cookie, form, page, query, redirect, type ApiAnswer, type ApiRequest } from "../../shared/http.ts";
import { findClient, host, isLoopback } from "./clients.ts";
import { Lifetime, findResource, mayUse } from "./config.ts";
import type { AuthContext } from "./context.ts";
import { loginFor, signInUrl } from "./github.ts";
import { OAuthError, PKCE_METHOD } from "./metadata.ts";
import { consentPage, errorPage } from "./pages.ts";
import { TokenKind, sha256, sign, verify, type SignIn } from "./tokens.ts";

// Binds a sign-in to the browser that saw the consent page
const CONSENT_COOKIE = "auth_consent";
const NONCE_BYTES = 32;
// Random IDs that make each code unique, so that each can be used once
const ID_BYTES = 16;

/** GET /oauth/authorize: check the request, then show the consent page */
export async function authorize(ctx: AuthContext, request: ApiRequest): Promise<ApiAnswer> {
  const params = query(request);
  const client = params.client_id ? await findClient(ctx, params.client_id) : "client_id is missing";
  if (typeof client === "string") return page(HttpStatus.BadRequest, errorPage(`The app is not known: ${client}.`));
  if (!params.redirect_uri || !client.redirectUris.includes(params.redirect_uri)) {
    return page(HttpStatus.BadRequest, errorPage("The app asked to be sent back to an address it did not register."));
  }
  // From here on, errors go back to the app.
  const back = (error: OAuthError, description: string) => backToClient(ctx, params.redirect_uri, params.state, { error, error_description: description });
  if (params.response_type !== "code") return back(OAuthError.UnsupportedResponseType, "only response_type=code");
  if (!params.code_challenge || params.code_challenge_method !== PKCE_METHOD) {
    return back(OAuthError.InvalidRequest, "PKCE with S256 is required");
  }
  const resource = findResource(ctx, params.resource);
  if (!resource) return back(OAuthError.InvalidTarget, "name a resource this server gives tokens for");

  const nonce = ctx.random(NONCE_BYTES);
  const signIn: SignIn = {
    client_id: params.client_id, redirect_uri: params.redirect_uri, code_challenge: params.code_challenge,
    resource: resource.url, state: params.state,
  };
  const pending = await sign(ctx, { k: TokenKind.Pending, exp: ctx.now() + Lifetime.Pending, nonce: sha256(nonce), ...signIn });
  return page(HttpStatus.Ok, consentPage({
    clientName: client.name, resourceName: resource.name, redirectHost: host(params.redirect_uri),
    loopback: isLoopback(params.redirect_uri), pending, nonce,
  }), [consentCookie(nonce, Lifetime.Pending)]);
}

/** POST /oauth/authorize: the answer on the consent page */
export async function decide(ctx: AuthContext, request: ApiRequest): Promise<ApiAnswer> {
  const fields = form(request);
  const pending = await verify(ctx, fields.pending, TokenKind.Pending);
  if (!pending) return page(HttpStatus.BadRequest, errorPage("This sign-in has expired."));
  // The form must come from the consent page in this browser: a page elsewhere
  // cannot send the cookie along, nor know the nonce.
  const nonce = cookie(request, CONSENT_COOKIE);
  if (!nonce || nonce !== fields.nonce || sha256(nonce) !== pending.nonce) {
    return page(HttpStatus.Forbidden, errorPage("This sign-in was not started in this browser."));
  }
  if (fields.decision !== "allow") {
    return backToClient(ctx, pending.redirect_uri, pending.state, { error: OAuthError.AccessDenied, error_description: "cancelled" });
  }
  return redirect(signInUrl(ctx, fields.pending));
}

/** GET /oauth/callback: GitHub sends the browser back after the sign-in */
export async function callback(ctx: AuthContext, request: ApiRequest): Promise<ApiAnswer> {
  const params = query(request);
  const pending = await verify(ctx, params.state, TokenKind.Pending);
  if (!pending) return page(HttpStatus.BadRequest, errorPage("This sign-in has expired."));
  const nonce = cookie(request, CONSENT_COOKIE);
  if (!nonce || sha256(nonce) !== pending.nonce) {
    return page(HttpStatus.Forbidden, errorPage("This sign-in was not started in this browser."));
  }
  const cookies = [consentCookie("", 0)];
  const back = (values: Record<string, string>) => ({ ...backToClient(ctx, pending.redirect_uri, pending.state, values), cookies });
  if (!params.code) return back({ error: OAuthError.AccessDenied, error_description: "the GitHub sign-in was cancelled" });

  let login: string;
  try {
    login = await loginFor(ctx, params.code);
  } catch (error) {
    ctx.log(`GitHub sign-in failed: ${error}`);
    return back({ error: OAuthError.ServerError, error_description: "the GitHub sign-in failed" });
  }
  const resource = findResource(ctx, pending.resource);
  if (!resource || !mayUse(resource, login)) {
    const name = resource?.name ?? pending.resource;
    ctx.log(`turned away GitHub user ${login} for ${pending.resource}`);
    await ctx.services.notify(`Sign-in: the GitHub user ${login} tried to use ${name} and was turned away.`);
    return back({ error: OAuthError.AccessDenied, error_description: `${login} may not use ${name}` });
  }
  const signIn: SignIn = {
    client_id: pending.client_id, redirect_uri: pending.redirect_uri, code_challenge: pending.code_challenge,
    resource: pending.resource, state: pending.state,
  };
  const code = await sign(ctx, { ...signIn, k: TokenKind.Code, exp: ctx.now() + Lifetime.Code, jti: ctx.random(ID_BYTES), login });
  ctx.log(`${login} signed in for ${pending.resource}`);
  return back({ code });
}

// --- Helpers -----------------------------------------------------------------

/** Send the browser back to the client, with the result and the issuer (RFC 9207) */
function backToClient(ctx: AuthContext, redirectUri: string, state: string | undefined, values: Record<string, string>): ApiAnswer {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  if (state !== undefined) url.searchParams.set("state", state);
  url.searchParams.set("iss", ctx.auth.issuer);
  return redirect(url.toString());
}

/** Sent back only to /oauth, only over https, and not along with requests from other sites */
function consentCookie(value: string, maxAge: number): string {
  return `${CONSENT_COOKIE}=${value}; Path=/oauth; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}
