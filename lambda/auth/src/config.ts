// The authorization server's settings: the fixed limits, and what terraform/modules/auth/main.tf
// puts in the environment. It knows nothing of Minecraft: it signs people in with
// GitHub and gives out tokens for the resources it is told about, and finds them.
import { DAY, HOUR, MINUTE } from "../../shared/time.ts";
import type { AuthContext } from "./context.ts";

/** How long, in seconds, each kind of token is valid */
export const Lifetime = {
  // From the consent page to the end of the GitHub sign-in
  Pending: 10 * MINUTE,
  // The code the client trades for tokens, right after the sign-in
  Code: MINUTE,
  Access: HOUR,
  // After this, the person signs in again
  Refresh: 30 * DAY,
} as const;

/** How long the authorization server waits for the outside, in milliseconds */
export const AuthTimeout = {
  GitHub: 8000,
  // Fetching a client's metadata document
  ClientDocument: 3000,
} as const;

// A client metadata document larger than this is refused.
export const MAX_CLIENT_DOCUMENT_BYTES = 16 * 1024;

/** A server that accepts this server's access tokens, such as the MCP server */
export interface Resource {
  /** Its address: the tokens' audience (aud), e.g. https://abc.execute-api.eu-central-1.amazonaws.com/mcp */
  url: string;
  /** Shown on the consent page, e.g. "the Minecraft server" */
  name: string;
  scope: string;
  /** The GitHub logins, in lower case, that may get tokens for it. Their roles are the resource's business. */
  users: string[];
}

export interface AuthConfig {
  /** Its own address, e.g. https://abc.execute-api.eu-central-1.amazonaws.com */
  issuer: string;
  resources: Resource[];
  /** The SSM parameter with the Ed25519 private key */
  keyParam: string;
  /** The DynamoDB table of used codes and refresh tokens */
  tokensTable: string;
  githubClientId: string;
  githubSecretParam: string;
  /** The Lambda that posts its notifications (the bot) */
  notifyFunction: string;
}

/** Read the settings. A missing one fails at once, not later with an odd AWS error. */
export function readAuthConfig(env: NodeJS.ProcessEnv): AuthConfig {
  const get = (name: string) => {
    const value = env[name];
    if (value === undefined) throw new Error(`${name} is not set`);
    return value;
  };
  return {
    issuer: trimSlash(get("AUTH_ISSUER")),
    resources: readResources(get("AUTH_RESOURCES")),
    keyParam: get("AUTH_KEY_PARAM"),
    tokensTable: get("AUTH_TOKENS_TABLE"),
    githubClientId: get("GITHUB_CLIENT_ID"),
    githubSecretParam: get("GITHUB_SECRET_PARAM"),
    notifyFunction: get("AUTH_NOTIFY_FUNCTION"),
  };
}

/** The resource a client names (RFC 8707), or the only one if it names none. Undefined
 *  if it names one this server does not know, or names none and there are several. */
export function findResource(ctx: AuthContext, named: string | undefined): Resource | undefined {
  const { resources } = ctx.auth;
  if (named === undefined) return resources.length === 1 ? resources[0] : undefined;
  return resources.find((r) => r.url === trimSlash(named));
}

/** Whether a GitHub login may get tokens for the resource. Logins are not case-sensitive. */
export function mayUse(resource: Resource, login: string): boolean {
  return resource.users.includes(login.toLowerCase());
}

export function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

// --- Helpers -----------------------------------------------------------------

/** GitHub logins are not case-sensitive, so they are kept in lower case. */
function readResources(json: string): Resource[] {
  const resources: Resource[] = JSON.parse(json);
  return resources.map((r) => ({ ...r, url: trimSlash(r.url), users: r.users.map((login) => login.toLowerCase()) }));
}
