// MCP over Streamable HTTP, without sessions: each POST to /mcp is one JSON-RPC
// request, answered with JSON. Speaks both eras of the protocol:
//   - 2026-07-28: no initialize; every request names its version in _meta and in
//     the MCP-Protocol-Version, Mcp-Method and Mcp-Name headers
//   - 2025-03-26 to 2025-11-25: initialize first, then requests with the
//     MCP-Protocol-Version header
import { authenticate } from "./access.ts";
import * as config from "./config.ts";
import type { McpContext } from "./config.ts";
import * as http from "../../../shared/http.ts";
import type { ApiAnswer, ApiRequest } from "../../../shared/http.ts";
import * as tools from "./tools.ts";
import type { ToolResult, User } from "./tools.ts";

/** The methods the MCP server knows. A client first learns what kind of server this is
 *  (initialize or server/discover, depending on its protocol version), then which
 *  tools it may use (tools/list), then calls them (tools/call). */
const Method = {
  /** The handshake of the older versions (2025-03-26 to 2025-11-25), the client's
   *  first request: it names the version it speaks, and the server answers with the
   *  version they agree on, that it offers tools, its name and the instructions for
   *  the AI. The 2026-07-28 version has no handshake: each request names its version. */
  Initialize: "initialize",
  /** Whether the server is there at all: answered with an empty result */
  Ping: "ping",
  /** In 2026-07-28, what initialize was: which versions the server speaks, that it
   *  offers tools, and the instructions for the AI. It does not list the tools. */
  Discover: "server/discover",
  /** The tools this person may use, by their role: each one's name, description and
   *  arguments (a JSON schema), so that the AI knows when and how to call it */
  ToolsList: "tools/list",
  /** Runs one tool with its arguments, and returns its text answer */
  ToolsCall: "tools/call",
} as const;
type Method = (typeof Method)[keyof typeof Method];

/** What a POST to /mcp turned out to carry, once its body and headers are checked */
const Incoming = {
  NotJson: "notJson",
  NotJsonRpc: "notJsonRpc",
  NoMethod: "noMethod",
  // A notification, e.g. notifications/initialized: no id, nothing to answer
  Notification: "notification",
  UnsupportedVersion: "unsupportedVersion",
  HeaderMismatch: "headerMismatch",
  Request: "request",
} as const;

const ALL_VERSIONS: string[] = [config.ProtocolVersion.Modern, ...config.ProtocolVersion.Legacy];

/** What the client sends to answer to: null for errors that come before its id is known */
type RpcId = string | number | null;

interface RpcParams {
  /** tools/call: the tool's name and its arguments */
  name?: unknown;
  arguments?: unknown;
  /** initialize: the version the client speaks */
  protocolVersion?: unknown;
  /** 2026-07-28: the version again, among other things */
  _meta?: Record<string, unknown>;
}

interface RpcRequest {
  jsonrpc?: string;
  id?: RpcId;
  method?: string;
  params?: RpcParams;
}

/** A request that passed the checks: it has a method and an id to answer to */
interface RpcCall extends RpcRequest {
  id: RpcId;
  method: string;
}

interface RpcErrorBody {
  code: number;
  message: string;
  data?: unknown;
}

type Classified =
  | { kind: typeof Incoming.NotJson | typeof Incoming.NotJsonRpc | typeof Incoming.Notification }
  | { kind: typeof Incoming.NoMethod; message: RpcRequest }
  | { kind: typeof Incoming.UnsupportedVersion; message: RpcCall; version: string }
  | { kind: typeof Incoming.HeaderMismatch; message: RpcCall; problem: string }
  // version is undefined for initialize, which names its version in the body
  | { kind: typeof Incoming.Request; message: RpcCall; version: string | undefined };

/** What a method returns: its result, or an error with the HTTP status to send it with */
type Outcome =
  | { result: Record<string, unknown> }
  | { error: RpcErrorBody; status: number };

/** POST /mcp (GET and DELETE are answered 405: no streams, no sessions) */
export async function onMcp(ctx: McpContext, request: ApiRequest, httpMethod: string): Promise<ApiAnswer> {
  if (httpMethod !== "POST") {
    return http.empty(http.HttpStatus.MethodNotAllowed, { allow: "POST" });
  }

  const user = await authenticate(ctx, request);
  const turnedAway = !("login" in user);
  if (turnedAway) {
    return user; // 401, with where to sign in
  }

  const incoming = classify(request);
  switch (incoming.kind) {
    case Incoming.NotJson:
      return rpcError(http.HttpStatus.BadRequest, null, {
        code: config.RpcError.ParseError,
        message: "the body is not JSON",
      });

    case Incoming.NotJsonRpc:
      return rpcError(http.HttpStatus.BadRequest, null, {
        code: config.RpcError.InvalidRequest,
        message: "send one JSON-RPC 2.0 message",
      });

    case Incoming.NoMethod:
      return rpcError(http.HttpStatus.BadRequest, incoming.message.id, {
        code: config.RpcError.InvalidRequest,
        message: "no method",
      });

    case Incoming.Notification:
      return http.empty(http.HttpStatus.Accepted);

    case Incoming.UnsupportedVersion:
      return rpcError(http.HttpStatus.BadRequest, incoming.message.id, {
        code: config.RpcError.UnsupportedVersion,
        message: `unsupported protocol version ${incoming.version}`,
        data: { supported: ALL_VERSIONS, requested: incoming.version },
      });

    case Incoming.HeaderMismatch:
      return rpcError(http.HttpStatus.BadRequest, incoming.message.id, {
        code: config.RpcError.HeaderMismatch,
        message: incoming.problem,
      });

    case Incoming.Request:
      return answer(ctx, user, incoming.message, incoming.version);
  }
}

// --- Helpers: checking the request -------------------------------------------

/** What the request carries: the first check it fails, or a request to answer */
function classify(request: ApiRequest): Classified {
  let message: unknown;
  try {
    message = JSON.parse(http.bodyText(request));
  } catch {
    return { kind: Incoming.NotJson };
  }

  if (!isJsonRpc(message)) {
    return { kind: Incoming.NotJsonRpc };
  }
  if (typeof message.method !== "string") {
    return { kind: Incoming.NoMethod, message };
  }
  if (message.id === undefined) {
    return { kind: Incoming.Notification };
  }
  const call = message as RpcCall;

  // The handshake names its version in the body, and agrees on one there.
  if (call.method === Method.Initialize) {
    return { kind: Incoming.Request, message: call, version: undefined };
  }

  // Every other request names it in a header; without one, the spec says which.
  const version = http.header(request, config.McpHeader.Version) ?? config.VERSION_WITHOUT_HEADER;
  if (!ALL_VERSIONS.includes(version)) {
    return { kind: Incoming.UnsupportedVersion, message: call, version };
  }

  // The newest version repeats the version, method and tool in headers, which must match the body.
  if (version === config.ProtocolVersion.Modern) {
    const problem = headerMismatch(request, call, version);
    if (problem) {
      return { kind: Incoming.HeaderMismatch, message: call, problem };
    }
  }

  return { kind: Incoming.Request, message: call, version };
}

/** Whether the body is one JSON-RPC 2.0 message: an object, not a batch or a bare value */
function isJsonRpc(message: unknown): message is RpcRequest {
  const isObject = typeof message === "object" && message !== null && !Array.isArray(message);
  return isObject && (message as RpcRequest).jsonrpc === config.JSONRPC;
}

/** Why the headers of a 2026-07-28 request do not match its body, or undefined if they do */
function headerMismatch(request: ApiRequest, message: RpcCall, version: string): string | undefined {
  if (message.params?._meta?.[config.META_VERSION] !== version) {
    return "the MCP-Protocol-Version header does not match _meta";
  }
  if (http.header(request, config.McpHeader.Method) !== message.method) {
    return "the Mcp-Method header does not match the method";
  }
  const isToolCall = message.method === Method.ToolsCall;
  if (isToolCall && toolNameHeader(request) !== message.params?.name) {
    return "the Mcp-Name header does not match the tool name";
  }
  return undefined;
}

/** The Mcp-Name header, decoded if it came as =?base64?...?= */
function toolNameHeader(request: ApiRequest): string {
  const raw = http.header(request, config.McpHeader.Name) ?? "";
  const encoded = raw.match(config.BASE64_HEADER)?.[1];
  if (encoded === undefined) {
    return raw;
  }
  return Buffer.from(encoded, "base64").toString();
}

// --- Helpers: answering it ---------------------------------------------------

/** Runs the method and answers in the shape of the request's protocol version */
async function answer(
  ctx: McpContext,
  user: User,
  message: RpcCall,
  version: string | undefined,
): Promise<ApiAnswer> {
  const outcome = await dispatch(ctx, user, message);
  const isModern = version === config.ProtocolVersion.Modern;

  if ("error" in outcome) {
    // The older versions send every JSON-RPC error with 200; the newest uses HTTP statuses too.
    const status = isModern ? outcome.status : http.HttpStatus.Ok;
    return rpcError(status, message.id, outcome.error);
  }

  let result = outcome.result;
  if (isModern) {
    result = withServerInfo(result);
  }
  return http.json(http.HttpStatus.Ok, { jsonrpc: config.JSONRPC, id: message.id, result });
}

async function dispatch(ctx: McpContext, user: User, message: RpcCall): Promise<Outcome> {
  switch (message.method as Method) {
    case Method.Initialize:
      return { result: initialize(message) };
    case Method.Ping:
      return { result: {} };
    case Method.Discover:
      return { result: discover() };
    case Method.ToolsList:
      return { result: listTools(user) };
    case Method.ToolsCall:
      return callTool(ctx, user, message);
    default:
      return {
        error: { code: config.RpcError.MethodNotFound, message: `unknown method ${message.method}` },
        status: http.HttpStatus.NotFound,
      };
  }
}

/** The older handshake: agree on a version, say what the server offers */
function initialize(message: RpcCall): Record<string, unknown> {
  return {
    protocolVersion: agreedVersion(message.params?.protocolVersion),
    capabilities: { tools: {} },
    serverInfo: config.SERVER_INFO,
    instructions: config.INSTRUCTIONS,
  };
}

/** The version the client asked for if this server speaks it, else the newest older one */
function agreedVersion(requested: unknown): string {
  const legacy: readonly string[] = config.ProtocolVersion.Legacy;
  if (typeof requested === "string" && legacy.includes(requested)) {
    return requested;
  }
  return legacy[0];
}

/** The newer handshake's answer, for server/discover */
function discover(): Record<string, unknown> {
  return {
    supportedVersions: ALL_VERSIONS,
    capabilities: { tools: {} },
    instructions: config.INSTRUCTIONS,
    ttlMs: config.CACHE_MS,
    cacheScope: config.CACHE_SCOPE,
  };
}

function listTools(user: User): Record<string, unknown> {
  return {
    tools: tools.toolsFor(user).map(tools.describeTool),
    ttlMs: config.CACHE_MS,
    cacheScope: config.CACHE_SCOPE,
  };
}

async function callTool(ctx: McpContext, user: User, message: RpcCall): Promise<Outcome> {
  const name = message.params?.name;
  // A tool the person's role does not allow is unknown to them.
  const tool = tools.findTool(user, name);
  if (!tool) {
    return invalidParams(`unknown tool ${name}`);
  }

  const args = message.params?.arguments;
  const problem = tools.checkArguments(tool, args);
  if (problem) {
    return invalidParams(problem);
  }

  const given = (args ?? {}) as Record<string, unknown>;
  ctx.log(`${user.login} (${user.role}) calls ${tool.name} ${JSON.stringify(given)}`);
  try {
    const toolAnswer = await tool.run(ctx, user, given);
    return { result: toolResult(toolAnswer) };
  } catch (error) {
    ctx.log(`${tool.name} by ${user.login} failed: ${error}`);
    const failed = { text: `${tool.title} failed. Try again in a minute.`, isError: true };
    return { result: toolResult(failed) };
  }
}

/** A tool's answer as MCP sends it: the text, and the structured data and error flag if there are */
function toolResult(toolAnswer: ToolResult): Record<string, unknown> {
  const result: Record<string, unknown> = {
    content: [{ type: "text", text: toolAnswer.text }],
  };
  if (toolAnswer.structured) {
    result.structuredContent = toolAnswer.structured;
  }
  if (toolAnswer.isError) {
    result.isError = true;
  }
  return result;
}

/** Wrong tool arguments are the tool's business, not the transport's: HTTP 200 even in 2026-07-28 */
function invalidParams(message: string): Outcome {
  return {
    error: { code: config.RpcError.InvalidParams, message },
    status: http.HttpStatus.Ok,
  };
}

/** The newest version marks a result as complete and names the server in it */
function withServerInfo(result: Record<string, unknown>): Record<string, unknown> {
  return {
    resultType: config.RESULT_COMPLETE,
    ...result,
    _meta: { [config.META_SERVER_INFO]: config.SERVER_INFO },
  };
}

function rpcError(status: number, id: RpcId | undefined, error: RpcErrorBody): ApiAnswer {
  return http.json(status, { jsonrpc: config.JSONRPC, id: id ?? null, error });
}
