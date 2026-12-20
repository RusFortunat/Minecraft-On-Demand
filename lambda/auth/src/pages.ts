// The web pages people see while they sign in: the consent page, and errors.
// No scripts and no outside resources (../http.ts sets a strict policy).
import { escapeHtml } from "../../shared/http.ts";

const STYLE = `body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#1d1d1f}
h1{font-size:1.4rem}.app{font-weight:600}.where{font-family:ui-monospace,monospace;background:#f2f2f5;padding:.1rem .3rem}
.warn{background:#fff4e5;padding:.6rem .8rem;border-radius:.4rem}form{display:flex;gap:.6rem;margin-top:1.5rem}
button{font-size:1rem;padding:.6rem 1.2rem;border-radius:.4rem;border:1px solid #888;background:#fff;cursor:pointer}
button[value=allow]{background:#1f6feb;color:#fff;border-color:#1f6feb}`;

export interface ConsentPage {
  clientName: string;
  /** What the app may use, e.g. "the Minecraft server" */
  resourceName: string;
  redirectHost: string;
  /** The redirect goes to the user's own computer */
  loopback: boolean;
  pending: string;
  nonce: string;
}

/** Asks whether this app may use the resource in the user's name. Required by the MCP
 *  spec, because all apps share the one GitHub sign-in. */
export function consentPage({ clientName, resourceName, redirectHost, loopback, pending, nonce }: ConsentPage): string {
  const resource = escapeHtml(resourceName);
  return layout(`Connect to ${resourceName}?`, `
<h1>Connect <span class="app">${escapeHtml(clientName)}</span> to ${resource}?</h1>
<p>It will be able to use ${resource} in your name, as far as your role there allows.</p>
<p>After you sign in, you are sent back to <span class="where">${escapeHtml(redirectHost)}</span>.</p>
${loopback ? `<p class="warn">That is an app on your own computer. Continue only if you just started connecting it.</p>` : ""}
<p>Only continue if you started this yourself. Next, GitHub asks you to sign in; only the people the
owner allowed get in.</p>
<form method="post" action="/oauth/authorize">
  <input type="hidden" name="pending" value="${escapeHtml(pending)}">
  <input type="hidden" name="nonce" value="${escapeHtml(nonce)}">
  <button type="submit" name="decision" value="allow">Continue with GitHub</button>
  <button type="submit" name="decision" value="deny">Cancel</button>
</form>`);
}

/** Something is wrong with the sign-in, and there is no safe place to send the user back to */
export function errorPage(text: string): string {
  return layout("Sign-in failed", `<h1>Sign-in failed</h1><p>${escapeHtml(text)}</p>
<p>Close this page and connect again from your app.</p>`);
}

// --- Helpers -----------------------------------------------------------------

function layout(title: string, body: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>${STYLE}</style></head><body>${body}</body></html>`;
}
