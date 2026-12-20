# Authorization server

The authorization server signs people in with their GitHub account and gives apps
*tokens* to act for them. Today it serves one app, the [MCP server](mcp.md), which lets
AI clients start, stop and check the Minecraft server. It knows nothing of Minecraft,
though: any other app that accepts its tokens can be added (see
[Another app](#another-app)).

It is its own Lambda behind the project's public HTTP API (`terraform/modules/auth`,
`terraform/modules/api`), with its own code (`lambda/auth/`) and its own IAM role. It
alone can read the signing key and GitHub's secret; the apps only check its tokens.

## Who does what

| Part | Who | What it does |
|---|---|---|
| Identity provider | **GitHub** | Holds your account and password, and says who you are, e.g. `a-friend` |
| Authorization server | **The auth Lambda** | Asks GitHub who you are, decides whether you may use the app, and hands the client tokens. Holds no accounts and no passwords |
| Resource server | **The MCP server**, in the server-control Lambda | Accepts the tokens on `/mcp`, checking them with the authorization server's public key |
| Client | **The AI app**: Claude, ChatGPT, Cursor, … | Gets the tokens and sends one with every request. Never sees your GitHub password or GitHub's token |

This setup is called a broker, or federated login; the
[MCP authorization spec](https://modelcontextprotocol.io/specification/latest/basic/authorization)
calls it the *third-party authorization flow*. The authorization server follows OAuth 2.1
as that spec requires.

## Words used here

- **OAuth (Open Authorization)** is the standard way to let an app act for you without
  giving it your password. You sign in on the page of whoever holds your account, never
  in the app, and the app gets a *token*.

  This is plain OAuth, not OpenID Connect (OIDC). With OIDC the sign-in would also return
  an *ID token*, a signed statement of who signed in. GitHub OAuth Apps give none, so the
  server asks `api.github.com/user` instead (step 14). MCP clients need none either: they
  only need to be allowed to use the tools.
- **A token** is a string that the client sends instead of a password. This server's
  tokens are **JWTs** (JSON Web Tokens): three parts joined by dots, a header, the JSON
  *claims* and a signature, each base64url. An access token's claims, for example:
  `{"iss":"https://…","sub":"a-friend","aud":"https://…/mcp","client_id":"…","scope":"minecraft","exp":…}`.
  Anybody can read the claims, so they hold nothing secret. Nobody can change them,
  though: a changed token no longer matches its signature.
- **The key pair** makes and checks the signatures (Ed25519). The *private key* signs; only
  the authorization server has it. The *public key* checks; anybody may have it. So the
  MCP server can check every token but make none.
- **JWKS** (JSON Web Key Set) is the public key as JSON, published at
  `/.well-known/jwks.json`. Each token's header names the key it was signed with (`kid`).
- **SSM** is AWS Systems Manager. Its *Parameter Store* keeps small settings and secrets
  by name. A `SecureString` parameter is stored encrypted, and only an AWS role whose IAM
  policy allows `ssm:GetParameter` on that name can read it
  (`terraform/modules/auth/roles.tf`). Only the
  auth Lambda's role can read its two: the private key
  (`/minecraft-on-demand/auth-signing-key`) and GitHub's client secret. Neither is in the
  code, in git or in Terraform's state. The Lambda reads them at its first request and
  keeps them in memory.
- **PKCE** ("pixie", Proof Key for Code Exchange) proves that the app that finishes a
  sign-in is the one that started it. Before it starts, the client picks a long random
  secret, the *verifier*, and sends only its SHA-256 hash, the *challenge*. At the end it
  has to show the verifier itself. A hash cannot be turned back into what was hashed, so
  someone who catches the code on its way back (in the browser's history, or as another
  app on the same computer) cannot use it. `S256` names that hash method.
- **`/.well-known/...`** is a fixed place on a server, by a standard (RFC 8615), where it
  describes itself. That way a client needs only the one URL you paste, and finds
  everything else there.
- **A redirect** is the server telling the browser "go to this address now" (HTTP 302).
  The sign-in moves between the server, GitHub and the client this way, passing short
  values along in the address.

## Step by step

The letters and numbers are the phases and steps of the diagram. Its "MCP server" lane
holds two Lambdas behind the one address: steps 1–3 and 21–24 are the MCP server in the
server-control Lambda, steps 4–20 the authorization server.

![How signing in works: an AI client finds the sign-in and registers (A); the person agrees on a consent page (B) and signs in with GitHub (C); the authorization server checks the login and gives the client its tokens, or turns it away (D); with the token, the client calls tools, and the server starts the server in AWS while the bot posts in the control room (E)](mcp.svg)

**A. Find the sign-in and register (1–5).** The client knows only the URL you pasted.

1–2. It calls `POST /mcp` without a token and gets `401 Unauthorized` with a pointer:

```
WWW-Authenticate: Bearer resource_metadata="https://…/.well-known/oauth-protected-resource/mcp", scope="minecraft"
```

3. That document of the MCP server (RFC 9728) says which address the tokens are for, and
who hands them out:

```json
{ "resource": "https://…/mcp", "authorization_servers": ["https://…"], "scopes_supported": ["minecraft"] }
```

4. The authorization server's own document (RFC 8414) lists its addresses and rules:

```json
{ "authorization_endpoint": "https://…/oauth/authorize", "token_endpoint": "https://…/oauth/token",
  "registration_endpoint": "https://…/oauth/register", "jwks_uri": "https://…/.well-known/jwks.json",
  "code_challenge_methods_supported": ["S256"], "token_endpoint_auth_methods_supported": ["none"],
  "client_id_metadata_document_supported": true }
```

`"none"` means clients have no password of their own. An app on your laptop or in your
browser cannot keep one secret, so PKCE does that job instead.

5. **Register.** Before any sign-in the server must know two things about an app: its
name, to show you on the consent page, and the addresses it may send the result back to
(*redirect URIs*). Otherwise anybody could start a sign-in that sends your result to their
own website. There are two ways:

- **Dynamic Client Registration** (RFC 7591), which most clients use today. The client
  sends `POST /oauth/register` with
  `{"client_name": "Some AI app", "redirect_uris": ["https://app.example/oauth/callback"]}`
  and gets a `client_id`. The server keeps no list of clients: the `client_id` is itself a
  signed token that holds the name and the addresses, so the server only has to check its
  signature later. Anybody may register, and registering grants nothing: it only says "an
  app called X wants its result sent to Y". Addresses must be https, `http://localhost`
  for desktop apps, or an app's own scheme such as `cursor://`; never `javascript:` and
  the like.
- **Client ID Metadata Document**, the newer way. The client's `client_id` is an https
  URL, e.g. `https://app.example/oauth/client.json`, and the server fetches that JSON to
  learn the name and addresses. Whoever controls that website vouches for them. The server
  fetches only from public host names, waits at most 3 seconds, reads at most 16 KB, and
  the document must name its own URL as `client_id`.

**B. Consent (6–10).**

6–7. The client creates its PKCE pair and opens your browser at

```
/oauth/authorize?client_id=…&redirect_uri=https://app.example/oauth/callback
  &code_challenge=<SHA-256 of the verifier>&code_challenge_method=S256&state=<random>&resource=https://…/mcp
```

`state` is the client's own random value. It comes back unchanged at the end, so the
client knows the answer belongs to the sign-in it started. `resource` names the app the
tokens are for; a client that names none means the only one there is. The server checks
that it knows the client, that `redirect_uri` is exactly one of the addresses the client
registered, and that it gives tokens for the resource. If the client or the address is
wrong, it shows an error page and sends the browser nowhere, since an unknown address
could be anybody's.

8. The server shows **"Connect *app* to the Minecraft server?"**, with the address the
sign-in will go back to. The server stores nothing between the steps of a sign-in, so it
packs everything it needs to remember into a **pending token**. That is a signed token,
valid for 10 minutes, holding the `client_id`, the `redirect_uri`, the PKCE challenge, the
resource, the client's `state` and the hash of a *nonce*. The nonce is 32 random bytes,
made up for this one sign-in. The page carries the pending token and the nonce in hidden
form fields, and sets a **cookie**:

```
Set-Cookie: auth_consent=<the nonce>; Path=/oauth; Max-Age=600; HttpOnly; Secure; SameSite=Lax
```

The cookie carries nothing but that random nonce: no login, no token. The browser sends it
back only to `/oauth/...` on this server, only over https, and for 10 minutes at most.
Scripts on pages cannot read it (`HttpOnly`), and forms that other websites post here do
not carry it (`SameSite=Lax`).

**Why the cookie?** It ties the sign-in to *your* browser. Without it, an attacker could
start a sign-in for an app they registered with their own address, take the GitHub link
from it and send you that link. If you have signed in to this GitHub app before, GitHub
lets you through without asking, and would send your result to the attacker's address. With
the cookie, the server takes the sign-in only from the browser that saw the consent page
for it. Your browser never got the attacker's cookie, so their link fails for you.

9. **Continue** posts the form back to `/oauth/authorize`. The server checks that the
pending token is genuine and not expired, that the cookie holds the same nonce as the form,
and that its hash is the one in the pending token. **Cancel** sends the client
`access_denied`.

10. The browser goes on to GitHub:
`https://github.com/login/oauth/authorize?client_id=<the GitHub app's ID>&redirect_uri=https://…/oauth/callback&state=<the pending token>`.
No scopes are asked for: the server needs only your login name, which is public.

**C. Sign in with GitHub (11–15).**

11. You sign in to GitHub. The first time, GitHub also asks whether "Minecraft On Demand"
may know who you are.

12–13. GitHub sends the browser back to `/oauth/callback?code=<GitHub's code>&state=<the
pending token>`. The server checks the pending token, and the cookie once more, so the same
browser starts and finishes the sign-in. Then it deletes the cookie.

14. The server sends GitHub's code together with the GitHub app's **client secret**, read
from SSM, to GitHub. The secret proves that the request comes from this app: the code
alone is useless to anyone who catches it. GitHub answers with a GitHub token, and the
server asks `api.github.com/user` who that is.

15. GitHub answers with your login, e.g. `a-friend`. The server keeps only the login and
forgets GitHub's token: it is never stored, and never reaches the client.

**D. The login is checked (16–20).** The server looks the login up in the resource's
list of users, ignoring case. For the MCP server that list is everybody in `mcp_users`.

16–17. **On the list:** the server makes a **one-time code**, a signed token valid for 1
minute. It holds your login, the client, its `redirect_uri`, the resource and the PKCE
challenge. The browser goes back to the client with
`https://app.example/oauth/callback?code=…&state=…&iss=https://…`. The client checks that
`state` is its own, and `iss` says which server answered.

18. The client sends `POST /oauth/token` with `grant_type=authorization_code`, the code,
its `client_id`, the same `redirect_uri` and the **PKCE verifier**. The server checks that
the code is genuine and less than a minute old, and that it was made for this client and
address. It also checks that the SHA-256 of the verifier is the challenge from step 7, and
that the code was not used before. A DynamoDB table remembers the used codes until they
expire.

19. The answer holds two tokens:
`{"access_token": "…", "token_type": "Bearer", "expires_in": 3600, "refresh_token": "…"}`.

- The **access token** goes with every request to the app, so it lives only 1 hour.
- The **refresh token** goes only to `/oauth/token`, with `grant_type=refresh_token`, to
  get a new pair when the access token runs out. It lives 30 days, and works once: each
  refresh gives a new one. That is why you sign in only once per app.

20. **Not on the list:** the browser goes back to the client with
`error=access_denied&error_description=<login> may not use the Minecraft server`, and the
control room is told who tried. Nothing was issued.

**E. Every request (21–24)** is the app's business: [how the MCP server checks a
token](mcp.md#how-a-tool-call-is-checked).

## Tokens

All of them are JWTs signed with the one private key. The header's `typ` says whether a
token is an access token or one of the server's own, so one never passes for the other.

| Token | Read by | Lives | Holds |
|---|---|---|---|
| `client_id` | the server | for ever | the app's name and redirect addresses |
| pending | the server | 10 minutes | a sign-in in progress (step 8) |
| code | the server | 1 minute | who signed in, for which client and resource (step 16) |
| refresh token | the server | 30 days | who, which client, which resource |
| **access token** (`typ: at+jwt`, RFC 9068) | the app | 1 hour | `iss`, `sub` (the login), `aud` (the app), `client_id`, `scope`, `exp` |

An app checks an access token like this:

1. Fetch the public keys from `/.well-known/jwks.json` once, and again only when a token
   names a key it has not seen. The MCP server does so at most once a minute.
2. Check the signature with the key the header names, and that `typ` is `at+jwt`.
3. Check that `iss` is the authorization server, `aud` is the app's own address, and
   `exp` has not passed.
4. Decide what `sub` may do. The token carries no role: the MCP server looks the login up
   in `mcp_users` on every request, so a change there takes effect at once.

## What keeps it safe

- **Only the authorization server can make tokens.** Its private key is in SSM, readable
  by its role alone; apps get only the public key. GitHub's token never leaves the Lambda.
- **Each token is for one purpose and one app** (`typ`, and `aud` for access tokens).
- **Codes and refresh tokens work once.** The used ones are kept in a DynamoDB table until
  they would have expired anyway. Each refresh gives a new refresh token.
- **Consent per client.** Every app shares the one GitHub sign-in, so the server asks
  before each one, and shows where the sign-in goes back to. A cookie ties the consent
  and the GitHub sign-in to the same browser, so a link to GitHub's page alone is useless.
- **Redirects** go only to the exact addresses a client registered: https, `localhost`
  for desktop apps, or an app's own scheme such as `cursor://`.
- **Removing somebody** from the resource's users stops their refreshes at once.
- **To sign everybody out**, raise `value_wo_version` of `aws_ssm_parameter.auth_key` in
  `terraform/modules/auth/main.tf` and apply. That makes a new key pair, and every token
  ever issued stops working.

## Setup

### 1. GitHub OAuth App

The sign-in goes through a GitHub OAuth App in your account. Once:

1. Open https://github.com/settings/applications/new (Settings → Developer settings →
   OAuth Apps → New OAuth App) and fill in:

   | Field | Value |
   |---|---|
   | Application name | `Minecraft On Demand`, shown when people sign in |
   | Homepage URL | the repository's address |
   | Authorization callback URL | `https://example.com/oauth/callback` for now; see step 3 |
   | Enable Device Flow | off |

   A GitHub App works too (`/settings/apps/new`): no webhook, no permissions, "Only on
   this account", and "Expire user access tokens" on.

2. Note the **Client ID**. It is not a secret.
3. **Generate a new client secret** and store it in SSM at once; GitHub shows it only once.
   `read -s` keeps it off the screen and out of the shell history:

   ```sh
   read -rs SECRET   # paste the client secret, then Enter
   aws ssm put-parameter --region eu-central-1 --type SecureString \
     --name /minecraft-on-demand/github-oauth-client-secret --value "$SECRET"
   unset SECRET
   ```

   To change it later, generate a new one and run the same command with `--overwrite`.

### 2. Apply

In `terraform/terraform.tfvars`, set `github_oauth_client_id = "Ov23li..."`,
and the users of each app (for the MCP server: `mcp_users`, see [its setup](mcp.md#setup)).
Then:

```sh
cd terraform/persistent
terraform apply
terraform output oauth_callback_url   # for step 3
```

### 3. Set the callback URL

In the GitHub OAuth App, set **Authorization callback URL** to the output
`oauth_callback_url` (`https://<api>/oauth/callback`) and click **Update application**.
Until then, nobody can sign in.

## Another app

To sign people in for another app, add it to the `resources` of `module "auth"` in
`terraform/persistent/main.tf`:

```hcl
resources = [module.server_control.mcp_resource, {
  url   = "https://…/my-app"     # its address: the tokens' audience
  name  = "my app"               # on the consent page: "Connect … to my app?"
  scope = "my-app"
  users = ["a-friend"]           # GitHub logins that may get tokens for it
}]
```

The app points clients to the authorization server in its own
`/.well-known/oauth-protected-resource`, and checks tokens as described in
[Tokens](#tokens). A client names the app with `resource=<its url>`; with more than one
app, it has to.

## Limits and cost

- The HTTP API lets through 5 requests a second (bursts of 10) on each sign-in route and
  turns away the rest before they reach the Lambda.
- Cost is about $0 a month: Lambda and DynamoDB stay in their free tiers, and the HTTP API
  costs $1 per million requests.

## Troubleshooting

```sh
aws logs tail /aws/lambda/minecraft-on-demand-auth --since 1h
```

| Problem | Cause |
|---|---|
| GitHub says the redirect_uri is not associated | Setup step 3: the callback URL in the OAuth App |
| "may not use the Minecraft server" | The GitHub login is not in `mcp_users`, or misspelled |
| "Sign-in failed: not started in this browser" | Cookies blocked, or the sign-in took over 10 minutes |
| "The app is not known" | The client's registration came from before a key change: remove and add the connector again |
