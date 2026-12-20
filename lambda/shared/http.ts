// Reading requests from the HTTP API (payload format 2.0) and writing answers to
// them: shared by the authorization server (auth/) and the MCP server (mcp/).

/** The HTTP status codes the servers answer with. An object instead of an enum, as Node can only strip types. */
export const HttpStatus = {
  Ok: 200,
  Created: 201,
  Accepted: 202,
  NoContent: 204,
  Found: 302,
  BadRequest: 400,
  Unauthorized: 401,
  Forbidden: 403,
  NotFound: 404,
  MethodNotAllowed: 405,
  InternalError: 500,
} as const;

// Every page is shown on its own: never in a frame, no scripts, no outside resources.
const PAGE_SECURITY = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://github.com; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
};
// Tokens and sign-in steps must never be cached.
const NO_STORE = { "cache-control": "no-store" };

/** A request from the HTTP API (payload format 2.0, headers in lower case) */
export interface ApiRequest {
  rawPath?: string;
  rawQueryString?: string;
  requestContext: { http?: { method?: string } };
  headers?: Record<string, string | undefined>;
  cookies?: string[];
  queryStringParameters?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
}

export interface ApiAnswer {
  statusCode: number;
  headers?: Record<string, string>;
  cookies?: string[];
  body?: string;
}

/** Answers requests of the HTTP API: the authorization server's, the MCP server's */
export type Handler = (request: ApiRequest) => Promise<ApiAnswer>;

/** An answer to a request this code makes with fetch: only what it reads */
export interface FetchAnswer {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

/** fetch, as far as this code uses it, so that the tests can fake it */
export type Fetch = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string;
  signal?: AbortSignal; redirect?: "error" }) => Promise<FetchAnswer>;

export function method(request: ApiRequest): string {
  return request.requestContext.http?.method?.toUpperCase() ?? "GET";
}

export function header(request: ApiRequest, name: string): string | undefined {
  return request.headers?.[name.toLowerCase()];
}

export function query(request: ApiRequest): Record<string, string> {
  return clean(request.queryStringParameters ?? {});
}

export function bodyText(request: ApiRequest): string {
  return request.isBase64Encoded ? Buffer.from(request.body ?? "", "base64").toString() : request.body ?? "";
}

/** A form (application/x-www-form-urlencoded), as the OAuth endpoints get them */
export function form(request: ApiRequest): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(bodyText(request)));
}

export function cookie(request: ApiRequest, name: string): string | undefined {
  const all = request.cookies ?? (header(request, "cookie")?.split(";") ?? []);
  for (const pair of all) {
    const [key, ...value] = pair.trim().split("=");
    if (key === name) return value.join("=");
  }
  return undefined;
}

export function json(statusCode: number, body: unknown, headers: Record<string, string> = {}): ApiAnswer {
  return { statusCode, headers: { "content-type": "application/json", ...NO_STORE, ...headers }, body: JSON.stringify(body) };
}

export function redirect(location: string, cookies?: string[]): ApiAnswer {
  return { statusCode: HttpStatus.Found, headers: { location, ...NO_STORE }, cookies };
}

export function page(statusCode: number, html: string, cookies?: string[]): ApiAnswer {
  return { statusCode, headers: { "content-type": "text/html; charset=utf-8", ...PAGE_SECURITY, ...NO_STORE }, cookies, body: html };
}

export function empty(statusCode: number, headers: Record<string, string> = {}): ApiAnswer {
  return { statusCode, headers };
}

/** Text for a web page, with HTML's special characters escaped */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// --- Helpers -----------------------------------------------------------------

function clean(values: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter((e): e is [string, string] => e[1] !== undefined));
}
