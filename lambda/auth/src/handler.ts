/**
 * The authorization server: signs people in with GitHub and gives out tokens for
 * the resources it is told about (AUTH_RESOURCES), such as the MCP server. It
 * knows nothing of what the resources do. docs/authorization.md has the flow.
 *   - /.well-known/...: where and how to sign in, and the public keys (metadata.ts)
 *   - /oauth/register: clients register (clients.ts)
 *   - /oauth/authorize, /oauth/callback: the sign-in in the browser (signin.ts)
 *   - /oauth/token: the tokens (token.ts)
 *   - OPTIONS: a browser's preflight; the HTTP API adds the CORS headers
 */
import { HttpStatus, empty, json, method, type ApiRequest, type Handler } from "../../shared/http.ts";
import { register } from "./clients.ts";
import type { AuthContext } from "./context.ts";
import { authorizationServer, jwks } from "./metadata.ts";
import { authorize, callback, decide } from "./signin.ts";
import { token } from "./token.ts";

/** The requests the server answers. An object instead of an enum, as Node can only strip types. */
export const AuthRoute = {
  Preflight: "preflight",
  AuthorizationServer: "authorizationServer",
  Jwks: "jwks",
  Register: "register",
  Authorize: "authorize",
  Decide: "decide",
  Callback: "callback",
  Token: "token",
  NotFound: "notFound",
} as const;
export type AuthRoute = (typeof AuthRoute)[keyof typeof AuthRoute];

export function createAuthHandler(ctx: AuthContext): Handler {
  return async function handler(request: ApiRequest) {
    const httpMethod = method(request);
    const route = findAuthRoute(httpMethod, request.rawPath ?? "/");
    try {
      switch (route) {
        case AuthRoute.Preflight:
          return empty(HttpStatus.NoContent);
        case AuthRoute.AuthorizationServer:
          return authorizationServer(ctx);
        case AuthRoute.Jwks:
          return await jwks(ctx);
        case AuthRoute.Register:
          return await register(ctx, request);
        case AuthRoute.Authorize:
          return await authorize(ctx, request);
        case AuthRoute.Decide:
          return await decide(ctx, request);
        case AuthRoute.Callback:
          return await callback(ctx, request);
        case AuthRoute.Token:
          return await token(ctx, request);
        case AuthRoute.NotFound:
          return json(HttpStatus.NotFound, { error: "not_found" });
      }
    } catch (error) {
      ctx.log(`${httpMethod} ${request.rawPath} failed: ${error}`);
      return json(HttpStatus.InternalError, { error: "server_error" });
    }
  };
}

/** Which request this is, by method and path */
export function findAuthRoute(httpMethod: string, path: string): AuthRoute {
  if (httpMethod === "OPTIONS") return AuthRoute.Preflight;
  if (httpMethod === "GET" && path === "/.well-known/oauth-authorization-server") return AuthRoute.AuthorizationServer;
  if (httpMethod === "GET" && path === "/.well-known/jwks.json") return AuthRoute.Jwks;
  if (httpMethod === "POST" && path === "/oauth/register") return AuthRoute.Register;
  if (httpMethod === "GET" && path === "/oauth/authorize") return AuthRoute.Authorize;
  if (httpMethod === "POST" && path === "/oauth/authorize") return AuthRoute.Decide;
  if (httpMethod === "GET" && path === "/oauth/callback") return AuthRoute.Callback;
  if (httpMethod === "POST" && path === "/oauth/token") return AuthRoute.Token;
  return AuthRoute.NotFound;
}
