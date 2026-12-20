// Clients: who they are and where a sign-in may send them back to. A client
// is known in one of two ways, as the MCP spec allows:
//   - Client ID Metadata Document: its client_id is an https URL to a JSON document
//     with its name and redirect addresses, which the server fetches
//   - Dynamic Client Registration (older clients): it registers its name and
//     redirect addresses, and gets a client_id that the server signed, so the
//     server stores nothing
import { AuthTimeout, MAX_CLIENT_DOCUMENT_BYTES } from "./config.ts";
import type { AuthContext } from "./context.ts";
import { HttpStatus, bodyText, json, type ApiAnswer, type ApiRequest } from "../../shared/http.ts";
import { TokenKind, sign, verify } from "./tokens.ts";

// Schemes a browser must never be sent to with a sign-in code
const FORBIDDEN_SCHEMES = ["javascript:", "data:", "file:", "vbscript:", "blob:", "about:"];
// Addresses on the user's own computer, where desktop clients wait for the code
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const MAX_REDIRECT_URIS = 10;
const MAX_NAME_LENGTH = 100;
const UNNAMED = "An unnamed app";

export interface Client {
  name: string;
  redirectUris: string[];
}

/** POST /oauth/register: Dynamic Client Registration (RFC 7591) */
export async function register(ctx: AuthContext, request: ApiRequest): Promise<ApiAnswer> {
  let metadata: { client_name?: unknown; redirect_uris?: unknown; token_endpoint_auth_method?: unknown };
  try {
    metadata = JSON.parse(bodyText(request));
  } catch {
    return registrationError("invalid_client_metadata", "The body is not JSON.");
  }
  const redirectUris = metadata.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > MAX_REDIRECT_URIS
    || !redirectUris.every((uri) => typeof uri === "string" && isSafeRedirect(uri))) {
    return registrationError("invalid_redirect_uri", "redirect_uris must be https addresses, addresses on this "
      + "computer (localhost) or an app's own scheme.");
  }
  const name = typeof metadata.client_name === "string" && metadata.client_name.trim()
    ? metadata.client_name.trim().slice(0, MAX_NAME_LENGTH) : UNNAMED;
  const clientId = await sign(ctx, { k: TokenKind.Client, name, redirect_uris: redirectUris });
  ctx.log(`registered client "${name}" for ${redirectUris.map(host).join(", ")}`);
  return json(HttpStatus.Created, {
    client_id: clientId,
    client_id_issued_at: Math.floor(ctx.now()),
    client_name: name,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
}

/** The client behind a client_id, or why it is not accepted */
export async function findClient(ctx: AuthContext, clientId: string): Promise<Client | string> {
  if (isDocumentUrl(clientId)) return fetchClientDocument(ctx, clientId);
  const registered = await verify(ctx, clientId, TokenKind.Client);
  if (!registered) return "unknown client_id";
  return { name: registered.name, redirectUris: registered.redirect_uris };
}

/** The host part of an address, to show the user where a sign-in goes back to */
export function host(uri: string): string {
  try {
    const url = new URL(uri);
    return url.host || `${url.protocol}//`;
  } catch {
    return uri;
  }
}

export function isLoopback(uri: string): boolean {
  try {
    return LOOPBACK_HOSTS.includes(new URL(uri).hostname);
  } catch {
    return false;
  }
}

// --- Helpers -----------------------------------------------------------------

function registrationError(error: string, description: string): ApiAnswer {
  return json(HttpStatus.BadRequest, { error, error_description: description });
}

/** https anywhere, http only on this computer, or an app's own scheme such as cursor:// */
function isSafeRedirect(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || FORBIDDEN_SCHEMES.includes(url.protocol)) return false;
  if (url.protocol === "http:") return LOOPBACK_HOSTS.includes(url.hostname);
  return true;
}

/** An https URL with a path, as the spec requires for metadata documents */
function isDocumentUrl(clientId: string): boolean {
  try {
    const url = new URL(clientId);
    return url.protocol === "https:" && url.pathname.length > 1;
  } catch {
    return false;
  }
}

async function fetchClientDocument(ctx: AuthContext, url: string): Promise<Client | string> {
  // Only names on the internet: an address such as https://10.0.0.1/ could reach
  // something that only this network may see.
  const hostname = new URL(url).hostname;
  if (/^[\d.]+$/.test(hostname) || hostname.startsWith("[") || LOOPBACK_HOSTS.includes(hostname)) {
    return "the client metadata document must be on a public host name";
  }
  let text: string;
  try {
    const answer = await ctx.services.fetch(url, {
      headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(AuthTimeout.ClientDocument),
    });
    if (!answer.ok) return `the client metadata document answered ${answer.status}`;
    text = await answer.text();
  } catch (error) {
    return `the client metadata document could not be fetched: ${errorName(error)}`;
  }
  if (Buffer.byteLength(text) > MAX_CLIENT_DOCUMENT_BYTES) return "the client metadata document is too large";
  let document: { client_id?: unknown; client_name?: unknown; redirect_uris?: unknown };
  try {
    document = JSON.parse(text);
  } catch {
    return "the client metadata document is not JSON";
  }
  if (document.client_id !== url) return "the client metadata document has another client_id";
  const uris = document.redirect_uris;
  if (!Array.isArray(uris) || !uris.every((uri) => typeof uri === "string" && isSafeRedirect(uri))) {
    return "the client metadata document has no valid redirect_uris";
  }
  const name = typeof document.client_name === "string" && document.client_name.trim()
    ? document.client_name.trim().slice(0, MAX_NAME_LENGTH) : UNNAMED;
  return { name, redirectUris: uris };
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : String(error);
}
