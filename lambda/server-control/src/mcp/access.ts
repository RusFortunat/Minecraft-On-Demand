// Who may send MCP requests: an access token from the authorization server, for
// this server, of a person still in mcp_users. The token is checked with the
// authorization server's public keys only: fetched from its jwks_uri once per
// Lambda instance, and again when a token names a key not seen yet (at most once
// a minute), so that a new key works without a restart. The MCP server can only
// check tokens with them, never make one. A client without a token learns where to
// sign in from the 401 and the protected resource metadata it points to.
//
// Any web page may call too (CORS, terraform/modules/api): a browser never adds the token
// by itself, so a page gets only as far as the person who signed in on it.
import {
  HttpStatus,
  empty,
  header,
  json,
  type ApiAnswer,
  type ApiRequest,
  type Fetch,
} from "../../../shared/http.ts";
import {
  JwtType,
  keyFromJwk,
  verifyJwt,
  type Claims,
  type FindKey,
  type PublicJwk,
} from "../../../shared/jwt.ts";
import { MINUTE } from "../../../shared/time.ts";
import { McpTimeout, SCOPE, mcpUrl, type McpContext, type Role } from "./config.ts";
import type { User } from "./tools.ts";

const BEARER = /^Bearer\s+(\S+)$/i;

// A token with an unknown key fetches the keys again at most this often, in seconds,
// so that made-up tokens cannot make the server fetch on every request.
const REFETCH_INTERVAL = MINUTE;

/** The person behind the request, or the answer that turns it away */
export async function authenticate(ctx: McpContext, request: ApiRequest): Promise<User | ApiAnswer> {
  const given = bearerToken(request);
  const claims = await verifyJwt(given, JwtType.Access, ctx.findKey);
  if (!claims || !isForThisServer(ctx, claims)) {
    const sentAToken = given !== undefined;
    return challenge(ctx, sentAToken);
  }

  const login = claims.sub as string;
  // Looked up on every request, so that somebody removed from mcp_users is out at once.
  const role = roleOf(ctx, login);
  if (!role) {
    return challenge(ctx, true);
  }
  return { login, role };
}

/** GET /.well-known/oauth-protected-resource[/mcp]: where to sign in (RFC 9728) */
export function protectedResource(ctx: McpContext): ApiAnswer {
  return json(HttpStatus.Ok, {
    resource: mcpUrl(ctx.mcp),
    authorization_servers: [ctx.mcp.authServer],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Minecraft On Demand",
  });
}

/** The role of a GitHub login, or undefined if it may not use the server */
export function roleOf(ctx: McpContext, login: string): Role | undefined {
  return ctx.mcp.users[login.toLowerCase()];
}

/** Finds the authorization server's public key for a token's kid, from its JWKS at url */
export function jwksKeys(url: string, fetch: Fetch, now: () => number): FindKey {
  let keys = new Map<string, PublicJwk>();
  let fetchedAt = -Infinity;

  async function refresh() {
    fetchedAt = now();
    const answer = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(McpTimeout.Jwks),
    });
    if (!answer.ok) {
      throw new Error(`${url} answered ${answer.status}`);
    }
    const { keys: published } = JSON.parse(await answer.text()) as { keys: PublicJwk[] };
    keys = new Map(published.map((jwk) => [jwk.kid, jwk]));
  }

  return async function findKey(kid) {
    const mayFetchAgain = now() - fetchedAt >= REFETCH_INTERVAL;
    if (!keys.has(kid) && mayFetchAgain) {
      await refresh();
    }
    const jwk = keys.get(kid);
    if (!jwk) {
      return undefined;
    }
    return keyFromJwk(jwk);
  };
}

// --- Helpers -----------------------------------------------------------------

/** 401 with where to sign in, so that the client can start the sign-in (RFC 9728) */
function challenge(ctx: McpContext, invalidToken: boolean): ApiAnswer {
  const metadata = `${ctx.mcp.baseUrl}/.well-known/oauth-protected-resource/mcp`;
  const parts = [`resource_metadata="${metadata}"`, `scope="${SCOPE}"`];
  if (invalidToken) {
    parts.unshift(`error="invalid_token"`);
  }
  return empty(HttpStatus.Unauthorized, { "www-authenticate": `Bearer ${parts.join(", ")}` });
}

/** The token in "Authorization: Bearer <token>", if there is one */
function bearerToken(request: ApiRequest): string | undefined {
  const match = header(request, "authorization")?.match(BEARER);
  return match?.[1];
}

/** Whether the access token's claims are for this server, from its authorization
 *  server, still valid, and name a person */
function isForThisServer(ctx: McpContext, claims: Claims): boolean {
  const fromOurAuthServer = claims.iss === ctx.mcp.authServer;
  const forThisServer = claims.aud === mcpUrl(ctx.mcp);
  const notExpired = typeof claims.exp === "number" && claims.exp > ctx.now();
  const namesAPerson = typeof claims.sub === "string";
  return fromOurAuthServer && forThisServer && notExpired && namesAPerson;
}
