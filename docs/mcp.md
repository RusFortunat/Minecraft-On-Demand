# MCP server

The MCP server lets AI assistants start, stop and check the Minecraft server, for the
people you trust. It speaks the open [Model Context Protocol](https://modelcontextprotocol.io),
so it works with any client that supports remote MCP servers and their sign-in: Claude,
ChatGPT, Cursor, VS Code and others. People sign in with their GitHub account at the
[authorization server](authorization.md); only the logins you list get in.

The MCP server is a layer on the Telegram bot's commands for AI clients, so it runs in the
server-control Lambda (`lambda/server-control/src/mcp/`, `terraform/modules/server-control/mcp.tf`): `start`, `stop` and `status` follow the same
rules as the Telegram commands, and the watchdog's idle stop and runtime limit still apply.
It is a *resource server*: it does not sign anybody in, it only checks the tokens.

## Tools

| Tool | Who | What it does |
|---|---|---|
| `status` | player, owner | Off, starting, running or shutting down; players online; the address |
| `players` | player, owner | Who is online (Minecraft lists at most 12 names) |
| `start` | player, owner | Starts the server, like `/start` |
| `stop` | player, owner | Stops it and saves the world, like `/stop`: refuses while somebody plays |
| `logs` | owner | The newest lines of the Minecraft or the watchdog log (`source`, `minutes`, `lines`) |
| `backups` | owner | The world's backup archives in S3, newest first, with the backup job's check of each |
| `costs` | owner | This month's AWS costs so far, AWS's forecast, and the budget |

A person sees only the tools of their role. `start` and `stop` are posted silently in the
Telegram control room with who did it, e.g. "MCP, start by <your_friend>: …". A failed one
raises an alarm there.

## Connecting a client

The `mcp_url`: `https://9cev9e3qu8.execute-api.eu-central-1.amazonaws.com/mcp`

In your AI client:

- **Claude** (claude.ai and the apps): Settings → Connectors → Add custom connector → the URL.
- **ChatGPT**: Settings → Connectors (developer mode) → add the URL as an MCP server with OAuth.
- **Claude Code**: `claude mcp add --transport http minecraft <mcp_url>`, then `/mcp` to sign in.
- **Cursor, VS Code and others**: add a remote (HTTP) MCP server with the URL.

The client opens a page that asks whether it may use the server, then GitHub's sign-in
(the first time GitHub also asks to authorize the app). After that the client keeps itself
signed in for up to 30 days. [Authorization](authorization.md#step-by-step) has every step.

Clients that run in a browser, such as the MCP Inspector, work too: the API allows calls
from any web page (CORS). That lets nobody else in: whatever the client, only the GitHub
logins in `mcp_users` get a token.

## How a tool call is checked

The client finds the sign-in through the MCP server: a request without a token gets
`401` and a pointer to `/.well-known/oauth-protected-resource/mcp`, which names the
authorization server. Everything from there on is the
[authorization server's](authorization.md#step-by-step).

With its access token, the client sends every request as
`Authorization: Bearer <token>` (steps 21–24 of the diagram there). The MCP server:

1. Checks the token with the authorization server's **public key**, which it fetches from
   `/.well-known/jwks.json` once per Lambda instance. It can check tokens, but never make
   one.
2. Checks that the token is an access token, from that authorization server, for this
   server's address, and not expired.
3. Looks the login up in `mcp_users` and gets the role. A tool the role does not allow
   does not exist for that person.
4. Runs the tool. `start` and `stop` follow the Telegram commands' rules, and are posted
   silently in the control room, with who did it.

What keeps it safe, beyond the [sign-in's own](authorization.md#what-keeps-it-safe):

- **Roles are looked up on every request**, not taken from the token, so changing
  `mcp_users` takes effect at once, even for a token that is still valid.
- **Any web page may call**, as browser-based clients must. A browser never adds the
  access token by itself (it is no cookie), so a page can do only what the person who
  signed in on it may do. The MCP spec's Origin check guards servers on `localhost`
  against DNS rebinding; this server is public, and the token is the check.
- **Unknown keys are not fetched again and again.** A made-up token that names an unknown
  key makes the server fetch the public keys at most once a minute.

## How MCP talks

In short: every `POST /mcp` carries one JSON-RPC message and gets one JSON answer back.
`GET` and `DELETE` get 405, because this server keeps no streams and no sessions. The
rest of this section explains why it looks like that.

### Three layers

An MCP conversation is three standards stacked on each other, each with its own job:

| Layer | Its job | Here |
|---|---|---|
| **Transport** | How the bytes travel between client and server | Streamable HTTP: `POST /mcp` |
| **Message format** | What a request and an answer look like | JSON-RPC 2.0 |
| **MCP** | Which requests exist and what they mean | `initialize`, `tools/list`, `tools/call`, … |

A comparison: the transport is the postal service, JSON-RPC is the form every letter is
written on, and MCP is the language the letters are written in.

"Streamable HTTP" is the MCP spec's name for its transport for remote servers. It doesn't
mean this server streams. The spec lets a server answer with a stream, but doesn't require
it, and this one always answers with plain JSON (see
[Streamable HTTP is no WebSocket](#streamable-http-is-no-websocket)).

### Why the body is JSON-RPC, not REST

REST and MCP keep the action, what the server should do, in different places.

A REST API puts the action in HTTP itself, in the method and the URL. The body carries
only data, if any:

```
POST /tools/start
Content-Type: application/json

{}
```

On its own, that body says nothing: whether it meant start, stop or delete was written on
the "envelope" (`POST /tools/start`), and the envelope is not part of the message.

MCP puts the action inside the message, so the message says everything by itself:

```json
{ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "start", "arguments": {} } }
```

MCP is built this way because it isn't tied to HTTP. It has two transports:

- **Streamable HTTP**, the spec's transport for remote servers, as here (streaming is
  optional, and this server doesn't stream): the client POSTs every message to the same
  URL, `/mcp`.
  The URL and method never change, so they tell the server nothing; it reads `method`
  from the body.
- **stdio**, for local servers (say, one that reads your files): the AI client doesn't
  connect anywhere; it starts the server as a program, writes messages to its standard
  input, one per line, and reads the answers from its standard output. A pipe is just a
  stream of bytes: no URLs, no GET or POST, no headers. The message is the only place the
  action can go.

So the same messages work over either transport, and nothing in MCP depends on HTTP. In
the postal comparison above: the transport delivers the letter without reading it, while
a REST request writes half of its instructions on the envelope.

[JSON-RPC 2.0](https://www.jsonrpc.org/specification) is the small standard MCP uses
to put the action in the message: "call this procedure with these arguments", in JSON.
A request has four fields:

```json
{ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "status", "arguments": {} } }
```

- `jsonrpc`: always `"2.0"`, so that the receiver knows the format.
- `method`: what to do. With HTTP that's the URL's job; here every request goes to the
  same `/mcp`.
- `params`: the arguments.
- `id`: chosen by the client. The answer carries the same `id`, so the client can tell
  which answer belongs to which request. On a pipe, several requests can be underway at
  once and the answers may come back in another order.

The answer has either a `result` or an `error`, never both:

```json
{ "jsonrpc": "2.0", "id": 1, "result": { "content": [{ "type": "text", "text": "The server is off." }] } }
{ "jsonrpc": "2.0", "id": 1, "error": { "code": -32601, "message": "unknown method tools/run" } }
```

A message **without** an `id` is a *notification*: it tells the server something and
gets no answer. For example, `notifications/initialized` says "I've read your handshake".
This server answers it with `202 Accepted` and an empty body.

### Streamable HTTP is no WebSocket

A **WebSocket** is one connection that stays open, through which both sides may send
whenever they like. **Streamable HTTP**, the transport for remote MCP servers, is plain
HTTP:

1. The client sends each message as its own `POST` to the one MCP address (`/mcp`).
2. The server answers in one of two ways, and the client accepts both
   (`Accept: application/json, text/event-stream`):
   - **plain JSON**: one answer, and the request is over, or
   - **a stream** ([Server-Sent Events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events)):
     the response stays open, and the server sends several messages through it before
     closing it. For example, progress updates and then the result, or a question back
     to the client.

   "Streamable" means just that: the answer *may* be a stream. It is still one request
   and one response, not a connection kept open for anything at any time.
3. Optionally, `GET /mcp` opens a stream through which the server can send messages
   without being asked, and an `Mcp-Session-Id` header ties a client's requests into a
   session, which `DELETE /mcp` ends.

This server uses only the first way: every answer is plain JSON, with no streams and no
sessions. It has nothing to send without being asked, because the Telegram bot posts
when the server is up, and a Lambda that held a response open would be billed for the
whole time. So `GET` and `DELETE` get `405 Method Not Allowed`. Because no request
depends on an earlier one, any Lambda instance can answer any request.

### A conversation, step by step

The sign-in comes first (see [How a tool call is checked](#how-a-tool-call-is-checked)).
Then every request carries `Authorization: Bearer <token>` and goes like this. Here it
is with a client that speaks a 2025 version:

| # | Client sends (`POST /mcp`) | Server answers |
|---|---|---|
| 1 | `initialize`, with the version it speaks | the version they agree on, that it offers tools, its name and instructions for the AI |
| 2 | `notifications/initialized` (no `id`) | `202`, no body |
| 3 | `tools/list` | the tools this person's role allows, each with a description and its arguments as a JSON schema |
| 4 | `tools/call` `{ "name": "start" }` | the tool's text: "Starting the server…" |

Steps 1–3 happen once, when the client connects. Step 4 happens whenever the AI decides
to use a tool, for example after you ask "is the Minecraft server up?". The tool
descriptions from step 3 are what the AI reads to decide which tool fits.

### The two versions this server speaks

**2025-03-26 to 2025-11-25.** The client starts with the `initialize` handshake (steps 1
and 2 above). After that, every request names the agreed version in the
`MCP-Protocol-Version` header. A request without the header counts as 2025-03-26, as the
spec says.

**2026-07-28.** There is no handshake, and every request stands on its own:
- **The version:** it's in each request's `MCP-Protocol-Version` header and again in
  `params._meta`.
- **Optional discovery:** a client may ask `server/discover` what `initialize` used to
  answer: which versions the server speaks, that it offers tools, and the instructions.
  It doesn't list the tools; `tools/list` still does that.
- **Headers that repeat the body:** `Mcp-Method` repeats the method, and `Mcp-Name` the
  tool's name, so that gateways and firewalls can see what a request does without
  reading its body. The server refuses a request whose headers and body disagree.
  A name with characters a header can't carry comes Base64-encoded, as `=?base64?…?=`.
- **Results:** every result is marked `"resultType": "complete"` and names the server in
  its `_meta`.

### Errors, on two levels

A request can fail before it reaches MCP, inside JSON-RPC, or inside a tool:

| What went wrong | Answer |
|---|---|
| No or invalid access token | `401`, with where to sign in. No JSON-RPC at all |
| Not `POST` | `405` |
| The body is no JSON | JSON-RPC error `-32700` (parse error) |
| Not one JSON-RPC 2.0 message, or no `method` | `-32600` (invalid request) |
| A method the server doesn't know | `-32601` (method not found) |
| An unknown tool, or wrong arguments | `-32602` (invalid params) |
| An unknown protocol version | `-32022`, with the versions it speaks |
| 2026-07-28: headers don't match the body | `-32020` |
| The tool ran, but what it did failed | **no** error: a normal `result` with `"isError": true`, so that the AI reads the text and can tell you |

The last row matters. A JSON-RPC error means "your request was wrong" and goes to the
client program. `isError` means "the action didn't work" and goes to the AI, which can
explain it or try again. With the 2025 versions every JSON-RPC error comes with HTTP
`200`; with 2026-07-28 the HTTP status matches it, e.g. `400` or `404`.

### Where this is in the code

- `lambda/server-control/src/mcp/handler.ts`: which path and HTTP method goes where.
- `protocol.ts`:
  - `classify` checks the request, in the order of the table above.
  - `dispatch` picks the method.
  - `answer` shapes the result for the request's version.
- `tools.ts`: the tools, their descriptions and argument schemas, and what each one
  answers.

## Setup

1. Set up the authorization server's GitHub OAuth App: [its setup](authorization.md#setup).
2. In `terraform/terraform.tfvars`, who may use the MCP server, and as what:

   ```hcl
   mcp_users = {
     "your-github-login" = "owner"  # every tool
     "a-friend"          = "player" # status, players, start, stop
   }
   ```

   GitHub logins are not case-sensitive. Everybody in `mcp_users` may sign in; removing
   somebody takes effect with the persistent stack's next apply, and their tokens stop working at
   once.
3. Apply, and add the address in your AI client:

   ```sh
   cd terraform/persistent
   terraform apply
   terraform output mcp_url
   ```

## Limits and cost

- The HTTP API lets through 5 MCP requests a second (bursts of 10) and turns away the
  rest before they reach the Lambda. The account allows only 10 Lambdas at once for
  everything, so this leaves room for Telegram and the checks.
- Cost is about $0 a month: the requests run in the server-control Lambda, in its free tier, and the
  HTTP API costs $1 per million requests. A `start` costs what the server costs.

## Troubleshooting

```sh
aws logs tail /aws/lambda/minecraft-on-demand-server-control --since 1h
```

| Problem | Cause |
|---|---|
| The client says the token is invalid | Removed from `mcp_users`, or the signing key was changed: sign in again |
| A tool is missing | The person's role is `player`: `logs`, `backups` and `costs` are the owner's |
| Signing in fails | See the [authorization server's troubleshooting](authorization.md#troubleshooting) |
