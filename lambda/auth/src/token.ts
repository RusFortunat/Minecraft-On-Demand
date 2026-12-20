// POST /oauth/token: the client trades the one-time code from the sign-in, with
// its PKCE verifier, for an access and a refresh token; later it trades the
// refresh token for new ones. Each code and refresh token works once.
import { HttpStatus, form, json, type ApiAnswer, type ApiRequest } from "../../shared/http.ts";
import { Lifetime, findResource, mayUse, type Resource } from "./config.ts";
import type { AuthContext } from "./context.ts";
import { GrantType, OAuthError } from "./metadata.ts";
import { TokenKind, sha256, sign, signAccessToken, verify } from "./tokens.ts";

// Random IDs that make each token unique, so that each refresh token can be used once
const ID_BYTES = 16;

export async function token(ctx: AuthContext, request: ApiRequest): Promise<ApiAnswer> {
  const fields = form(request);
  switch (fields.grant_type) {
    case GrantType.AuthorizationCode:
      return tradeCode(ctx, fields);
    case GrantType.RefreshToken:
      return tradeRefreshToken(ctx, fields);
    default:
      return tokenError(OAuthError.UnsupportedGrantType, "use authorization_code or refresh_token");
  }
}

// --- Helpers -----------------------------------------------------------------

async function tradeCode(ctx: AuthContext, fields: Record<string, string>): Promise<ApiAnswer> {
  const code = await verify(ctx, fields.code, TokenKind.Code);
  if (!code) return tokenError(OAuthError.InvalidGrant, "the code is not valid or has expired");
  if (fields.client_id !== code.client_id || fields.redirect_uri !== code.redirect_uri) {
    return tokenError(OAuthError.InvalidGrant, "the code was issued to another client or redirect_uri");
  }
  if (!fields.code_verifier || sha256(fields.code_verifier) !== code.code_challenge) {
    return tokenError(OAuthError.InvalidGrant, "the code_verifier does not match");
  }
  if (fields.resource !== undefined && findResource(ctx, fields.resource)?.url !== code.resource) {
    return tokenError(OAuthError.InvalidTarget, `the code is for ${code.resource}`);
  }
  if (!(await ctx.services.useOnce(`code:${code.jti}`, code.exp))) {
    return tokenError(OAuthError.InvalidGrant, "the code was used before");
  }
  return issueTokens(ctx, code.login, code.client_id, code.resource);
}

async function tradeRefreshToken(ctx: AuthContext, fields: Record<string, string>): Promise<ApiAnswer> {
  const refresh = await verify(ctx, fields.refresh_token, TokenKind.Refresh);
  if (!refresh) return tokenError(OAuthError.InvalidGrant, "the refresh token is not valid or has expired");
  if (fields.client_id !== refresh.client_id) return tokenError(OAuthError.InvalidGrant, "the refresh token was issued to another client");
  // Each refresh token works once; the answer carries a new one.
  if (!(await ctx.services.useOnce(`refresh:${refresh.jti}`, refresh.exp))) {
    ctx.log(`a refresh token of ${refresh.login} was used twice`);
    return tokenError(OAuthError.InvalidGrant, "the refresh token was used before");
  }
  return issueTokens(ctx, refresh.login, refresh.client_id, refresh.resource);
}

async function issueTokens(ctx: AuthContext, login: string, clientId: string, resourceUrl: string): Promise<ApiAnswer> {
  const resource: Resource | undefined = findResource(ctx, resourceUrl);
  if (!resource || !mayUse(resource, login)) return tokenError(OAuthError.InvalidGrant, `${login} may no longer use ${resourceUrl}`);
  const now = ctx.now();
  const access = await signAccessToken(ctx, {
    iss: ctx.auth.issuer, sub: login, aud: resource.url, client_id: clientId, scope: resource.scope,
    iat: Math.floor(now), exp: now + Lifetime.Access, jti: ctx.random(ID_BYTES),
  });
  const refresh = await sign(ctx, {
    k: TokenKind.Refresh, exp: now + Lifetime.Refresh, jti: ctx.random(ID_BYTES), client_id: clientId, resource: resource.url, login,
  });
  return json(HttpStatus.Ok, {
    access_token: access, token_type: "Bearer", expires_in: Lifetime.Access, refresh_token: refresh, scope: resource.scope,
  });
}

function tokenError(error: OAuthError, description: string): ApiAnswer {
  return json(HttpStatus.BadRequest, { error, error_description: description });
}
