// Signing in through GitHub: GitHub checks who somebody is, the authorization
// server then checks whether that login may use the resource. GitHub's token is
// used for this one question and then forgotten: it never reaches the client.
import { AuthTimeout } from "./config.ts";
import type { AuthContext } from "./context.ts";

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";
// GitHub requires a User-Agent; a generic one names nobody.
const USER_AGENT = "minecraft-on-demand-mcp";

/** Where to send the browser to sign in. No scopes: only the login is needed. */
export function signInUrl(ctx: AuthContext, state: string): string {
  const params = new URLSearchParams({
    client_id: ctx.auth.githubClientId,
    redirect_uri: `${ctx.auth.issuer}/oauth/callback`,
    state,
    allow_signup: "false",
  });
  return `${AUTHORIZE_URL}?${params}`;
}

/** The GitHub login behind the code GitHub sent back. Throws if GitHub says no. */
export async function loginFor(ctx: AuthContext, code: string): Promise<string> {
  const tokenAnswer = await call(ctx, TOKEN_URL, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
    body: new URLSearchParams({
      client_id: ctx.auth.githubClientId,
      client_secret: await ctx.services.secret(ctx.auth.githubSecretParam),
      code,
      redirect_uri: `${ctx.auth.issuer}/oauth/callback`,
    }).toString(),
  });
  const accessToken = tokenAnswer.access_token;
  if (typeof accessToken !== "string") throw new Error(`GitHub did not give a token: ${tokenAnswer.error ?? "no reason"}`);

  const user = await call(ctx, USER_URL, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${accessToken}`, "user-agent": USER_AGENT },
  });
  if (typeof user.login !== "string") throw new Error("GitHub did not say who signed in");
  return user.login;
}

// --- Helpers -----------------------------------------------------------------

async function call(ctx: AuthContext, url: string, init: { method?: string; headers: Record<string, string>; body?: string })
  : Promise<Record<string, unknown>> {
  const answer = await ctx.services.fetch(url, { ...init, signal: AbortSignal.timeout(AuthTimeout.GitHub) });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
  return JSON.parse(await answer.text());
}
