// The authorization server's tokens, all JWTs signed with its key (metadata.ts):
//   - its own, which only it reads: client IDs, sign-ins in progress, codes and
//     refresh tokens. They carry what it would otherwise have to store.
//   - access tokens, which resource servers check with the published public key.
// Anybody may read a JWT, so none holds anything secret.
import { createHash } from "node:crypto";
import { JwtType, signJwt, verifyJwt } from "../../shared/jwt.ts";
import type { AuthContext } from "./context.ts";
import { keyFinder, signingKey } from "./metadata.ts";

/** The kinds of its own tokens. Each is checked for its kind, so one cannot pass for another. */
export const TokenKind = {
  Client: "client", // a registered client: its client_id
  Pending: "pending", // a sign-in in progress: the consent page and GitHub's state
  Code: "code", // the authorization code the client trades for tokens
  Refresh: "refresh", // traded for new tokens when the access token expires
} as const;
export type TokenKind = (typeof TokenKind)[keyof typeof TokenKind];

/** A registered client */
export interface ClientToken {
  k: typeof TokenKind.Client;
  name: string;
  redirect_uris: string[];
}

/** Who signs in where, where it goes back to, and how the client proves it started it */
export interface SignIn {
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  /** The resource the tokens will be for */
  resource: string;
  /** The client's own state, sent back unchanged */
  state?: string;
}

export interface PendingToken extends SignIn {
  k: typeof TokenKind.Pending;
  exp: number;
  /** SHA-256 of the nonce in the consent cookie: binds the sign-in to this browser */
  nonce: string;
}

export interface CodeToken extends SignIn {
  k: typeof TokenKind.Code;
  exp: number;
  jti: string;
  login: string;
}

export interface RefreshToken {
  k: typeof TokenKind.Refresh;
  exp: number;
  jti: string;
  client_id: string;
  resource: string;
  login: string;
}

/** What an access token says (RFC 9068) */
export interface AccessClaims {
  iss: string;
  /** The GitHub login */
  sub: string;
  /** The resource it is for */
  aud: string;
  client_id: string;
  scope: string;
  iat: number;
  exp: number;
  jti: string;
}

type Token = ClientToken | PendingToken | CodeToken | RefreshToken;
type TokenOf<K extends TokenKind> = Extract<Token, { k: K }>;

export async function sign(ctx: AuthContext, token: Token): Promise<string> {
  const key = await signingKey(ctx);
  return signJwt(token, JwtType.Own, key.privateKey, key.jwk.kid);
}

/** The token if it is ours, of this kind and not expired; undefined otherwise */
export async function verify<K extends TokenKind>(ctx: AuthContext, token: string | undefined, kind: K)
  : Promise<TokenOf<K> | undefined> {
  const claims = await verifyJwt(token, JwtType.Own, keyFinder(ctx));
  if (!claims || claims.k !== kind) return undefined;
  if (typeof claims.exp === "number" && claims.exp <= ctx.now()) return undefined;
  return claims as unknown as TokenOf<K>;
}

export async function signAccessToken(ctx: AuthContext, claims: AccessClaims): Promise<string> {
  const key = await signingKey(ctx);
  return signJwt(claims, JwtType.Access, key.privateKey, key.jwk.kid);
}

/** SHA-256, as base64url: for PKCE and the consent nonce */
export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("base64url");
}
