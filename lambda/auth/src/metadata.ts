// What the authorization server publishes about itself, so that clients and
// resource servers need to know only its address: where and how to sign in, the
// OAuth words it uses, and its public key.
//
// The signing key is an Ed25519 private key that Terraform makes and keeps only in
// SSM, where only this Lambda's role can read it. Its public half is published at
// /.well-known/jwks.json, so that resource servers can check tokens without it.
import { createPrivateKey, type KeyObject } from "node:crypto";
import { HttpStatus, json, type ApiAnswer } from "../../shared/http.ts";
import { keyFromJwk, publicJwk, type FindKey, type PublicJwk } from "../../shared/jwt.ts";
import type { AuthContext } from "./context.ts";

/** The grant types of the token endpoint */
export const GrantType = {
  AuthorizationCode: "authorization_code",
  RefreshToken: "refresh_token",
} as const;

export const PKCE_METHOD = "S256";

/** The OAuth errors the authorization server answers with (RFC 6749) */
export const OAuthError = {
  InvalidRequest: "invalid_request",
  InvalidGrant: "invalid_grant",
  UnsupportedGrantType: "unsupported_grant_type",
  UnsupportedResponseType: "unsupported_response_type",
  AccessDenied: "access_denied",
  InvalidTarget: "invalid_target",
  ServerError: "server_error",
} as const;
export type OAuthError = (typeof OAuthError)[keyof typeof OAuthError];

// Made once per PEM: the PEM itself is read once per Lambda instance (services.secret).
const made = new Map<string, SigningKey>();

export interface SigningKey {
  privateKey: KeyObject;
  jwk: PublicJwk;
  publicKey: KeyObject;
}

/** GET /.well-known/oauth-authorization-server: where and how to sign in (RFC 8414) */
export function authorizationServer(ctx: AuthContext): ApiAnswer {
  const base = ctx.auth.issuer;
  return json(HttpStatus.Ok, {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    jwks_uri: `${base}/.well-known/jwks.json`,
    scopes_supported: ctx.auth.resources.map((r) => r.scope),
    response_types_supported: ["code"],
    grant_types_supported: Object.values(GrantType),
    code_challenge_methods_supported: [PKCE_METHOD],
    token_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
}

/** GET /.well-known/jwks.json: the public keys that check its tokens (RFC 7517).
 *  Today one; to change keys without signing everybody out, both would be published for a while. */
export async function jwks(ctx: AuthContext): Promise<ApiAnswer> {
  return json(HttpStatus.Ok, { keys: [(await signingKey(ctx)).jwk] });
}

export async function signingKey(ctx: AuthContext): Promise<SigningKey> {
  const pem = await ctx.services.secret(ctx.auth.keyParam);
  let key = made.get(pem);
  if (!key) {
    const privateKey = createPrivateKey(pem);
    const jwk = publicJwk(privateKey);
    key = { privateKey, jwk, publicKey: keyFromJwk(jwk) };
    made.set(pem, key);
  }
  return key;
}

/** Finds the public key by its kid, as a resource server does with the published keys */
export function keyFinder(ctx: AuthContext): FindKey {
  return async (kid) => {
    const key = await signingKey(ctx);
    return key.jwk.kid === kid ? key.publicKey : undefined;
  };
}
