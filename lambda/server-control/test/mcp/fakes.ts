// A fake outside world for the MCP server's tests: the bot's fake world, with the
// MCP server in the server-control Lambda. The authorization server is just a key pair
// here: the tests make the tokens it would give out, and the MCP server fetches
// the public key, as it does from the real one.
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createHandler } from "../../src/handler.ts";
import { Role, SCOPE, readMcpConfig, type McpConfig, type McpContext } from "../../src/mcp/config.ts";
import { createMcpHandler } from "../../src/mcp/handler.ts";
import { jwksKeys } from "../../src/mcp/access.ts";
import type { ApiAnswer, ApiRequest } from "../../../shared/http.ts";
import { JwtType, publicJwk, signJwt, type Claims } from "../../../shared/jwt.ts";
import { HOUR } from "../../../shared/time.ts";
import { World } from "../fakes.ts";

export const BASE = "https://api.example.com";
export const MCP_URL = `${BASE}/mcp`;
export const JWKS_URL = `${BASE}/.well-known/jwks.json`;
export const OWNER = "RusFortunat";
export const PLAYER = "a-friend";
export const LATEST = "2026-07-28";
// The authorization server's key; one for every test, so that a token from one world works in the next
export const SIGNING_KEY = generateKeyPairSync("ed25519").privateKey;
const KID = publicJwk(SIGNING_KEY).kid;

/** What the authorization server gives a client after the sign-in */
export interface Tokens {
  access_token: string;
  /** One of its own tokens, which is no access token */
  refresh_token: string;
}

export interface RequestOptions {
  body?: string;
  headers?: Record<string, string>;
}

/** The MCP server in the server-control Lambda in a fake world, and helpers to drive it like an AI client */
export class McpWorld {
  world = new World();
  mcp: McpConfig;
  /** How often the MCP server fetched the public keys */
  jwksFetches = 0;

  constructor(users: Record<string, string> = { [OWNER]: Role.Owner, [PLAYER]: Role.Player }) {
    this.mcp = readMcpConfig({
      MCP_BASE_URL: `${BASE}/`, MCP_AUTH_SERVER: BASE, MCP_JWKS_URL: JWKS_URL, MCP_USERS: JSON.stringify(users),
    });
    const world = this.world;
    // The authorization server's /.well-known/jwks.json
    const fetchKeys = async (url: string) => {
      this.jwksFetches++;
      const body = JSON.stringify({ keys: [publicJwk(SIGNING_KEY)] });
      return { ok: url === JWKS_URL, status: url === JWKS_URL ? 200 : 404, text: async () => body };
    };
    const ctx: McpContext = {
      ...world.ctx,
      mcp: this.mcp,
      findKey: jwksKeys(JWKS_URL, fetchKeys, () => world.aws.now),
    };
    world.handler = createHandler(world.ctx, createMcpHandler(ctx));
  }

  get logs() {
    return this.world.logs;
  }

  /** Any HTTP request to the server-control Lambda */
  async request(httpMethod: string, path: string, options: RequestOptions = {}): Promise<ApiAnswer> {
    const request: ApiRequest = {
      rawPath: path, requestContext: { http: { method: httpMethod } }, headers: options.headers ?? {}, body: options.body,
    };
    return await this.world.handler(request) as ApiAnswer;
  }

  /** The tokens the authorization server gives after somebody signed in */
  async signIn(login = OWNER): Promise<Tokens> {
    const now = this.world.aws.now;
    return {
      access_token: accessToken({ sub: login, iat: now, exp: now + HOUR }),
      refresh_token: signJwt({ k: "refresh", login, exp: now + HOUR }, JwtType.Own, SIGNING_KEY, KID),
    };
  }

  /** One MCP request, as a 2026-07-28 client sends it; returns the HTTP answer and its JSON */
  async rpc(token: string | undefined, rpcMethod: string, params: Record<string, unknown> = {},
    { version = LATEST, headers = {} as Record<string, string>, notification = false } = {}) {
    const meta = version === LATEST ? { _meta: { "io.modelcontextprotocol/protocolVersion": version,
      "io.modelcontextprotocol/clientCapabilities": {} } } : {};
    const standard: Record<string, string> = { "mcp-protocol-version": version, accept: "application/json, text/event-stream" };
    if (version === LATEST) standard["mcp-method"] = rpcMethod;
    if (version === LATEST && rpcMethod === "tools/call") standard["mcp-name"] = String(params.name);
    if (token) standard.authorization = `Bearer ${token}`;
    const answer = await this.request("POST", "/mcp", {
      headers: { ...standard, ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", ...(!notification && { id: 1 }), method: rpcMethod, params: { ...params, ...meta } }),
    });
    return { answer, body: answer.body ? JSON.parse(answer.body) : undefined };
  }

  /** Call a tool; returns its text, or throws the JSON-RPC error */
  async call(token: string, name: string, args: Record<string, unknown> = {}) {
    const { body } = await this.rpc(token, "tools/call", { name, arguments: args });
    if (body.error) throw new Error(body.error.message);
    return body.result as { content: { text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
  }
}

/** An access token as the authorization server signs it, for the MCP server, with changes */
export function accessToken(claims: Claims, key = SIGNING_KEY): string {
  const standard = { iss: BASE, aud: MCP_URL, client_id: "test-client", scope: SCOPE, jti: randomUUID() };
  return signJwt({ ...standard, ...claims }, JwtType.Access, key, publicJwk(key).kid);
}
