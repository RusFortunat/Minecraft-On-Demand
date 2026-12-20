// The MCP server's settings: the fixed limits, what
// terraform/modules/server-control/mcp.tf puts in the server-control Lambda's
// environment, and the protocol's fixed words and codes.
// Also what every part of it gets (McpContext). The bot's own settings come from
// ../config.ts.
import type { FindKey } from "../../../shared/jwt.ts";
import { HOUR, MS_PER_SECOND } from "../config.ts";
import type { Context } from "../context.ts";

/** The MCP versions this server speaks, newest first. The newest has no initialize. */
export const ProtocolVersion = {
  Modern: "2026-07-28",
  Legacy: ["2025-11-25", "2025-06-18", "2025-03-26"],
} as const;
// What a client that sends no MCP-Protocol-Version header speaks (the spec's rule)
export const VERSION_WITHOUT_HEADER = "2025-03-26";

export const SERVER_INFO = {
  name: "minecraft-on-demand",
  title: "Minecraft On Demand",
  version: "1.0.0",
};

export const JSONRPC = "2.0";
export const META_VERSION = "io.modelcontextprotocol/protocolVersion";
export const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";
// How long a client may keep the tool list and the discovery result, in milliseconds
export const CACHE_MS = HOUR * MS_PER_SECOND;
// Each person sees the tools of their own role, so no client may share the list.
export const CACHE_SCOPE = "private";
// 2026-07-28 marks a result that needs no further steps
export const RESULT_COMPLETE = "complete";

/** The headers in which the newest version repeats what the body says */
export const McpHeader = {
  Version: "mcp-protocol-version",
  Method: "mcp-method",
  Name: "mcp-name",
} as const;
// Mcp-Name values with characters a header cannot carry come as =?base64?...?=
export const BASE64_HEADER = /^=\?base64\?(.*)\?=$/;

export const INSTRUCTIONS = "Tools for a Minecraft server that runs only on demand. "
  + "Use status before anything else. "
  + "start takes a few minutes until players can join: check with status. "
  + "stop refuses while players are online. "
  + "The server also stops by itself when nobody has played for a while.";

/** The JSON-RPC and MCP error codes the server answers with */
export const RpcError = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  HeaderMismatch: -32020,
  UnsupportedVersion: -32022,
} as const;

/** How long the MCP server waits for the outside, in milliseconds */
export const McpTimeout = {
  // The authorization server's public keys
  Jwks: 3000,
} as const;

// The one OAuth scope: use the tools that your role allows
export const SCOPE = "minecraft";

/** What each person may do */
export const Role = {
  Owner: "owner", // every tool
  Player: "player", // status, players, start and stop
} as const;
export type Role = (typeof Role)[keyof typeof Role];

export interface McpConfig {
  /** The public address, e.g. https://abc.execute-api.eu-central-1.amazonaws.com */
  baseUrl: string;
  /** The authorization server that signs people in and gives out the tokens */
  authServer: string;
  /** Where it publishes the public keys that check its tokens */
  jwksUrl: string;
  /** GitHub logins, in lower case, and their roles */
  users: Record<string, Role>;
}

/** What every part of the MCP server gets: the bot's context (its AWS calls,
 *  Minecraft and Telegram), its own settings, and the authorization server's public
 *  keys. ../main.ts makes the real one, the tests a fake one. */
export interface McpContext extends Context {
  mcp: McpConfig;
  /** The authorization server's public keys, to check access tokens. It cannot make tokens. */
  findKey: FindKey;
}

/** Read the settings. A missing one fails at once, not later with an odd AWS error. */
export function readMcpConfig(env: NodeJS.ProcessEnv): McpConfig {
  const get = (name: string) => {
    const value = env[name];
    if (value === undefined) throw new Error(`${name} is not set`);
    return value;
  };
  return {
    baseUrl: get("MCP_BASE_URL").replace(/\/+$/, ""),
    authServer: get("MCP_AUTH_SERVER").replace(/\/+$/, ""),
    jwksUrl: get("MCP_JWKS_URL"),
    users: readUsers(get("MCP_USERS")),
  };
}

/** The address AI clients connect to, and the tokens are issued for */
export function mcpUrl(config: McpConfig): string {
  return `${config.baseUrl}/mcp`;
}

// --- Helpers -----------------------------------------------------------------

/** GitHub logins are not case-sensitive, so they are kept in lower case. */
function readUsers(json: string): Record<string, Role> {
  const users: Record<string, string> = JSON.parse(json);
  return Object.fromEntries(Object.entries(users).map(([login, role]) => {
    if (role !== Role.Owner && role !== Role.Player) throw new Error(`unknown role ${role} for ${login}`);
    return [login.toLowerCase(), role];
  }));
}
