// A fake outside world for the authorization server's tests: a fake GitHub, client
// metadata documents and the used-tokens table, and helpers that drive the server
// like a client and a browser do.
import { createHash, generateKeyPairSync } from "node:crypto";
import { readAuthConfig, type AuthConfig, type Resource } from "../src/config.ts";
import type { AuthContext } from "../src/context.ts";
import { createAuthHandler } from "../src/handler.ts";
import type { ApiAnswer, ApiRequest, FetchAnswer, Handler } from "../../shared/http.ts";

export const BASE = "https://api.example.com";
export const MCP_URL = `${BASE}/mcp`;
export const REDIRECT = "https://client.example.com/callback";
export const OWNER = "RusFortunat";
export const PLAYER = "a-friend";
export const VERIFIER = "a-code-verifier-that-is-long-enough-for-pkce-0123456789";
export const NOW = Date.UTC(2026, 11, 21, 12) / 1000;
const KEY_PARAM = "auth-key";
const GITHUB_SECRET = "gh-secret-value";

// One signing key for every test, so that a token from one world works in the next
export const SIGNING_KEY = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();

/** The time, in seconds since 1970, and what the server logged */
export class Clock {
  now = NOW;
  logs: string[] = [];

  later(seconds: number) {
    this.now += seconds;
  }
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  client_id: string;
}

/** The authorization server in a fake world */
export class AuthWorld {
  config: AuthConfig;
  ctx: AuthContext;
  handler: Handler;
  used = new Set<string>();
  notices: string[] = [];
  /** Who GitHub says signs in */
  githubLogin = OWNER;
  githubWorks = true;
  /** Client metadata documents on the web, by URL */
  documents = new Map<string, string>();
  fetched: string[] = [];
  clock: Clock;
  private counter = 0;

  /** users: who may use the MCP server; more resources may be added */
  constructor(users: string[] = [OWNER, PLAYER], clock = new Clock(), others: Resource[] = []) {
    this.clock = clock;
    const mcp: Resource = { url: MCP_URL, name: "the Minecraft server", scope: "minecraft", users };
    this.config = readAuthConfig({
      AUTH_ISSUER: `${BASE}/`, AUTH_RESOURCES: JSON.stringify([mcp, ...others]), AUTH_KEY_PARAM: KEY_PARAM,
      AUTH_TOKENS_TABLE: "used", GITHUB_CLIENT_ID: "gh-client", GITHUB_SECRET_PARAM: "gh-secret",
      AUTH_NOTIFY_FUNCTION: "bot",
    });
    this.ctx = {
      auth: this.config,
      now: () => clock.now,
      log: (text) => clock.logs.push(text),
      random: () => `r${++this.counter}`,
      services: {
        useOnce: async (id) => !this.used.has(id) && Boolean(this.used.add(id)),
        notify: async (text) => void this.notices.push(text),
        secret: async (name) => ({ [KEY_PARAM]: SIGNING_KEY, "gh-secret": GITHUB_SECRET })[name] ?? "",
        fetch: async (url, init) => this.fakeFetch(url, init),
      },
    };
    this.handler = createAuthHandler(this.ctx);
  }

  get logs() {
    return this.clock.logs;
  }

  /** Any HTTP request to the server */
  request(httpMethod: string, path: string, options: RequestOptions = {}): Promise<ApiAnswer> {
    return this.handler(apiRequest(httpMethod, path, options));
  }

  /** Register a client the older way (Dynamic Client Registration); returns its client_id */
  async register(redirectUris = [REDIRECT], name = "Test Client"): Promise<string> {
    const answer = await this.request("POST", "/oauth/register", { body: JSON.stringify({ client_name: name, redirect_uris: redirectUris }) });
    return JSON.parse(answer.body!).client_id;
  }

  /** Open the consent page; returns the page, its hidden fields and the cookie */
  async openConsent(clientId: string, extra: Record<string, string> = {}) {
    const answer = await this.request("GET", "/oauth/authorize", { query: {
      response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge(VERIFIER),
      code_challenge_method: "S256", state: "client-state", resource: MCP_URL, ...extra,
    } });
    const field = (name: string) => answer.body?.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? "";
    const cookie = answer.cookies?.[0]?.split(";")[0] ?? "";
    return { answer, pending: field("pending"), nonce: field("nonce"), cookie };
  }

  /** The whole sign-in, as a browser does it; returns the redirect back to the client */
  async authorizeAs(login: string, clientId?: string, extra: Record<string, string> = {}): Promise<URL> {
    this.githubLogin = login;
    const consent = await this.openConsent(clientId ?? await this.register(), extra);
    const decision = await this.request("POST", "/oauth/authorize", {
      body: new URLSearchParams({ pending: consent.pending, nonce: consent.nonce, decision: "allow" }).toString(),
      cookies: [consent.cookie],
    });
    const github = new URL(decision.headers!.location);
    const back = await this.request("GET", "/oauth/callback", {
      query: { code: "github-code", state: github.searchParams.get("state")! }, cookies: [consent.cookie],
    });
    return new URL(back.headers!.location);
  }

  /** Sign in and trade the code for tokens, for the MCP server or another resource */
  async signIn(login = OWNER, resource = MCP_URL): Promise<Tokens> {
    const clientId = await this.register();
    const back = await this.authorizeAs(login, clientId, { resource });
    const answer = await this.tokenRequest({
      grant_type: "authorization_code", code: back.searchParams.get("code")!, client_id: clientId, redirect_uri: REDIRECT,
      code_verifier: VERIFIER, resource,
    });
    return { ...JSON.parse(answer.body!), client_id: clientId };
  }

  tokenRequest(fields: Record<string, string>): Promise<ApiAnswer> {
    return this.request("POST", "/oauth/token", { body: new URLSearchParams(fields).toString() });
  }

  // --- Helpers ---------------------------------------------------------------

  private async fakeFetch(url: string, init: { method?: string; body?: string; headers?: Record<string, string> }): Promise<FetchAnswer> {
    this.fetched.push(url);
    const reply = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
    if (url === "https://github.com/login/oauth/access_token") {
      if (!this.githubWorks) return reply(500, {});
      const form = new URLSearchParams(init.body);
      const ok = form.get("client_secret") === GITHUB_SECRET && form.get("code") === "github-code";
      return reply(200, ok ? { access_token: "gh-token" } : { error: "bad_verification_code" });
    }
    if (url === "https://api.github.com/user") {
      return reply(init.headers?.authorization === "Bearer gh-token" ? 200 : 401, { login: this.githubLogin });
    }
    const document = this.documents.get(url);
    if (document !== undefined) return { ok: true, status: 200, text: async () => document };
    return reply(404, {});
  }
}

export interface RequestOptions {
  query?: Record<string, string>;
  body?: string;
  headers?: Record<string, string>;
  cookies?: string[];
}

/** A request as the HTTP API hands it to the Lambda */
export function apiRequest(httpMethod: string, path: string, options: RequestOptions = {}): ApiRequest {
  return {
    rawPath: path, requestContext: { http: { method: httpMethod } }, headers: options.headers ?? {},
    queryStringParameters: options.query, body: options.body, cookies: options.cookies,
  };
}

/** The PKCE challenge of a verifier */
export function challenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** The claims of a JWT, unchecked */
export function claimsOf(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
}
