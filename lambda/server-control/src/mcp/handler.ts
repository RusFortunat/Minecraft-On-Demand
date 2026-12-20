/**
 * MCP server that lets AI clients start, stop and check the Minecraft server for
 * the people in mcp_users. It is a resource server: people sign in at the
 * authorization server (../auth/), and it only checks the tokens.
 *   - POST /mcp: the MCP requests (protocol.ts), with an access token (access.ts)
 *   - /.well-known/oauth-protected-resource: where to sign in (access.ts)
 *
 * It runs in the server-control Lambda, which the HTTP API also sends these requests to.
 *   - OPTIONS: a browser's preflight; the HTTP API adds the CORS headers
 */
import type { McpContext } from "./config.ts";
import {
  HttpStatus,
  empty,
  json,
  method,
  type ApiRequest,
  type Handler,
} from "../../../shared/http.ts";
import { protectedResource } from "./access.ts";
import { onMcp } from "./protocol.ts";

const MCP_PATH = "/mcp";
// Where to sign in, also with the resource's path appended (RFC 9728)
const PROTECTED_RESOURCE_PATH = /^\/\.well-known\/oauth-protected-resource(\/mcp)?$/;

/** The requests the server answers. An object instead of an enum, as Node can only strip types. */
export const McpRoute = {
  Preflight: "preflight",
  Mcp: "mcp",
  ProtectedResource: "protectedResource",
  NotFound: "notFound",
} as const;
export type McpRoute = (typeof McpRoute)[keyof typeof McpRoute];

export function createMcpHandler(ctx: McpContext): Handler {
  return async function handler(request: ApiRequest) {
    const httpMethod = method(request);
    const route = findMcpRoute(httpMethod, request.rawPath ?? "/");
    try {
      switch (route) {
        case McpRoute.Preflight:
          return empty(HttpStatus.NoContent);
        case McpRoute.Mcp:
          return await onMcp(ctx, request, httpMethod);
        case McpRoute.ProtectedResource:
          return protectedResource(ctx);
        case McpRoute.NotFound:
          return json(HttpStatus.NotFound, { error: "not_found" });
      }
    } catch (error) {
      ctx.log(`${httpMethod} ${request.rawPath} failed: ${error}`);
      return json(HttpStatus.InternalError, { error: "server_error" });
    }
  };
}

/** Which request this is, by method and path */
export function findMcpRoute(httpMethod: string, path: string): McpRoute {
  if (httpMethod === "OPTIONS") {
    return McpRoute.Preflight;
  }
  if (path === MCP_PATH) {
    return McpRoute.Mcp;
  }
  if (httpMethod === "GET" && PROTECTED_RESOURCE_PATH.test(path)) {
    return McpRoute.ProtectedResource;
  }
  return McpRoute.NotFound;
}
