// The MCP server's tools: what each is called, who may use it, and how it answers.
// The actions themselves are the bot's (../server/): start, stop and status run its
// commands, so they follow the same rules (e.g. stop refuses while somebody is
// online); logs, backups and costs read through its AWS calls (../server/aws/).
import { Alarms } from "../alarms/alarms.ts";
import { DAY, MINUTE, MS_PER_SECOND } from "../config.ts";
import { CommandName } from "../server/commands.ts";
import type { Players } from "../server/minecraft.ts";
import { Outcome, runCommand, ServerStatus, serverStatus } from "../server/server.ts";
import { withState } from "../state.ts";
import { notify } from "../telegram/messages.ts";
import { Role, type McpContext } from "./config.ts";

/** Where the logs tool reads: the log stream prefixes in terraform/modules/server/ecs.tf */
const LogSource = {
  Minecraft: "minecraft",
  Watchdog: "watchdog",
} as const;
type LogSource = (typeof LogSource)[keyof typeof LogSource];

/** The logs tool's limits */
const LogLimit = {
  DefaultMinutes: 60,
  MaxMinutes: DAY / MINUTE,
  DefaultLines: 50,
  MaxLines: 200,
} as const;

const NO_ARGUMENTS = { type: "object", additionalProperties: false } as const;

/** Hints for the AI: the tool only reads, and only from this server */
const READS_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

/** The person behind a request */
export interface User {
  login: string;
  role: Role;
}

export interface ToolResult {
  text: string;
  structured?: Record<string, unknown>;
  isError?: boolean;
}

/** Hints for the AI about what a tool does (MCP tool annotations) */
interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
}

interface Tool {
  name: string;
  title: string;
  description: string;
  /** Who may use it: players' tools are also the owner's */
  role: Role;
  inputSchema: Record<string, unknown>;
  annotations: ToolAnnotations;
  run(ctx: McpContext, user: User, args: Record<string, unknown>): Promise<ToolResult>;
}

/** The part of a JSON schema that checkArguments understands */
interface ArgumentSchema {
  type: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
}

// The functions are declared below; JavaScript makes them available from the start.
const TOOLS: Tool[] = [
  {
    name: "status",
    title: "Server status",
    role: Role.Player,
    description: "Whether the Minecraft server is off, starting, running or shutting down, "
      + "how many players are online, and its address.",
    inputSchema: NO_ARGUMENTS,
    annotations: READS_ONLY,
    run: status,
  },
  {
    name: "players",
    title: "Players online",
    role: Role.Player,
    description: "Who is playing on the Minecraft server right now (Minecraft lists at most 12 names).",
    inputSchema: NO_ARGUMENTS,
    annotations: READS_ONLY,
    run: players,
  },
  {
    name: "start",
    title: "Start the server",
    role: Role.Player,
    description: "Starts the Minecraft server. "
      + "It takes a few minutes until players can join; check with status. "
      + "It stops by itself when nobody has played for a while, and after the maximum runtime.",
    inputSchema: NO_ARGUMENTS,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (ctx, user) => runServerCommand(ctx, user, CommandName.Start),
  },
  {
    name: "stop",
    title: "Stop the server",
    role: Role.Player,
    description: "Stops the Minecraft server and saves the world. "
      + "Refuses while players are online, or while the server does not answer and it cannot tell.",
    inputSchema: NO_ARGUMENTS,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (ctx, user) => runServerCommand(ctx, user, CommandName.Stop),
  },
  {
    name: "logs",
    title: "Server logs",
    role: Role.Owner,
    description: "The newest lines of the Minecraft server's log or of its watchdog's log, "
      + "which stops it when idle.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        source: {
          type: "string",
          enum: Object.values(LogSource),
          default: LogSource.Minecraft,
        },
        minutes: {
          type: "integer",
          minimum: 1,
          maximum: LogLimit.MaxMinutes,
          default: LogLimit.DefaultMinutes,
          description: "How far back to look",
        },
        lines: {
          type: "integer",
          minimum: 1,
          maximum: LogLimit.MaxLines,
          default: LogLimit.DefaultLines,
          description: "At most this many of the newest lines",
        },
      },
    },
    annotations: READS_ONLY,
    run: logs,
  },
  {
    name: "backups",
    title: "World backups",
    role: Role.Owner,
    description: "The world's backups (archives in S3), newest first, with the backup job's check of each.",
    inputSchema: NO_ARGUMENTS,
    annotations: READS_ONLY,
    run: backups,
  },
  {
    name: "costs",
    title: "AWS costs",
    role: Role.Owner,
    description: "This month's AWS costs so far, AWS's forecast for the month, and the monthly budget.",
    inputSchema: NO_ARGUMENTS,
    annotations: READS_ONLY,
    run: costs,
  },
];

/** The tools this person may use */
export function toolsFor(user: User): Tool[] {
  return TOOLS.filter((tool) => mayUse(user, tool));
}

/** The tool of this name, if this person may use it. A name that is no string finds none. */
export function findTool(user: User, name: unknown): Tool | undefined {
  return toolsFor(user).find((tool) => tool.name === name);
}

/** A tool as tools/list describes it */
export function describeTool(tool: Tool) {
  const { name, title, description, inputSchema, annotations } = tool;
  return { name, title, description, inputSchema, annotations };
}

/** Why the arguments do not fit the tool's schema, or undefined if they do */
export function checkArguments(tool: Tool, args: unknown): string | undefined {
  if (args === undefined) {
    return undefined;
  }
  const isObject = typeof args === "object" && args !== null && !Array.isArray(args);
  if (!isObject) {
    return "arguments must be an object";
  }

  const schemas = (tool.inputSchema.properties ?? {}) as Record<string, ArgumentSchema>;
  for (const [name, value] of Object.entries(args)) {
    const schema = schemas[name];
    if (!schema) {
      return `unknown argument ${name}`;
    }
    const problem = checkArgument(name, value, schema);
    if (problem) {
      return problem;
    }
  }
  return undefined;
}

// --- The tools ---------------------------------------------------------------

async function status(ctx: McpContext): Promise<ToolResult> {
  const now = ctx.now();
  return withState(ctx, async (state) => {
    const server = await serverStatus(ctx, state);
    const address = ctx.config.serverAddress;
    const players = server.status === ServerStatus.Running ? server.players : undefined;

    let minutes: number | undefined;
    if (state.started_at !== undefined) {
      minutes = Math.floor((now - state.started_at) / MINUTE);
    }

    return {
      text: describe(server.status, address, players, minutes),
      structured: { status: server.status, address, players, minutesSinceStart: minutes },
    };
  });
}

async function players(ctx: McpContext): Promise<ToolResult> {
  const instance = await ctx.aws.findInstance();
  let list: Players | null = null;
  if (instance?.address) {
    list = await ctx.askPlayers(instance.address);
  }

  if (!list) {
    return {
      text: "Nobody can play right now: the server is off or does not answer.",
      structured: { online: 0, names: [] },
    };
  }

  let text = `Players online: ${list.online}`;
  if (list.names.length > 0) {
    text += `: ${list.names.join(", ")}`;
  }
  return {
    text: `${text}.`,
    structured: { online: list.online, names: list.names },
  };
}

async function runServerCommand(ctx: McpContext, user: User, name: CommandName): Promise<ToolResult> {
  const result = await runCommand(ctx, name, ctx.now());
  const who = `MCP, ${name} by ${user.login}`;
  switch (result.outcome) {
    case Outcome.Done:
      await notify(ctx, `${who}:\n${result.answer}`);
      return { text: result.answer };

    case Outcome.Failed:
      ctx.log(`${name} by ${user.login} failed: ${result.error}`);
      await Alarms.Reported.raise(ctx, `${who} failed: ${result.error}`);
      return { text: "Something went wrong. Check the status in a minute.", isError: true };

    case Outcome.TimedOut:
      await Alarms.Reported.raise(ctx, `${who} did not finish in time. AWS may be slow or unreachable.`);
      return { text: "This is taking longer than usual. Check the status in a minute.", isError: true };
  }
}

async function logs(ctx: McpContext, _user: User, args: Record<string, unknown>): Promise<ToolResult> {
  const source = (args.source ?? LogSource.Minecraft) as LogSource;
  const minutes = (args.minutes ?? LogLimit.DefaultMinutes) as number;
  const count = (args.lines ?? LogLimit.DefaultLines) as number;

  const since = ctx.now() - minutes * MINUTE;
  const lines = await ctx.aws.readLogs(source, since, count);
  if (lines.length === 0) {
    return { text: `No ${source} log lines in the last ${minutes} minutes.` };
  }
  return { text: lines.join("\n") };
}

async function backups(ctx: McpContext): Promise<ToolResult> {
  const list = await ctx.aws.listBackups();
  if (list.length === 0) {
    return { text: "There are no backups yet.", structured: { backups: [] } };
  }

  const newestFirst = [...list].sort((a, b) => b.createdAt - a.createdAt);
  const rows = newestFirst.map((backup) => ({
    id: backup.id,
    created: isoTime(backup.createdAt),
    sizeGiB: backup.sizeGiB,
    check: backup.check,
  }));
  const lines = rows.map((row) => `${row.created}  ${row.id}  ${row.sizeGiB} GiB  check: ${row.check}`);
  return { text: lines.join("\n"), structured: { backups: rows } };
}

async function costs(ctx: McpContext): Promise<ToolResult> {
  const { limit, actual, forecast, unit } = await ctx.aws.budget();
  const money = (amount: number) => `${amount.toFixed(2)} ${unit}`;

  const sentences = [`This month so far: ${money(actual)} of the ${money(limit)} budget.`];
  if (forecast !== undefined) {
    sentences.push(`AWS expects ${money(forecast)} for the whole month.`);
  }
  sentences.push("AWS's figures can be several hours old.");

  return {
    text: sentences.join(" "),
    structured: { actual, forecast, limit, unit },
  };
}

// --- Helpers -----------------------------------------------------------------

/** Why one argument does not fit its schema, or undefined if it does */
function checkArgument(name: string, value: unknown, schema: ArgumentSchema): string | undefined {
  if (schema.type === "integer") {
    if (!Number.isInteger(value)) {
      return `${name} must be a whole number`;
    }
    const number = value as number;
    const tooSmall = schema.minimum !== undefined && number < schema.minimum;
    const tooLarge = schema.maximum !== undefined && number > schema.maximum;
    if (tooSmall || tooLarge) {
      return `${name} must be between ${schema.minimum} and ${schema.maximum}`;
    }
    return undefined;
  }

  if (schema.enum && !schema.enum.includes(value as string)) {
    return `${name} must be one of ${schema.enum.join(", ")}`;
  }
  return undefined;
}

/** The status tool's text */
function describe(
  status: ServerStatus,
  address: string,
  players: number | undefined,
  minutes: number | undefined,
): string {
  switch (status) {
    case ServerStatus.Off:
      return "The server is off.";
    case ServerStatus.ShuttingDown:
      return "The server is shutting down.";
    case ServerStatus.Starting:
      return `The server is starting, since ${minutes ?? 0} min.`;
    case ServerStatus.Running:
      return `The server is running at ${address}. Players online: ${players}.`;
    case ServerStatus.NotAnswering:
      return "The server is on, but does not answer right now.";
  }
}

/** A time in seconds since 1970, as 2026-12-20T12:00:00.000Z */
function isoTime(seconds: number): string {
  return new Date(seconds * MS_PER_SECOND).toISOString();
}

function mayUse(user: User, tool: Tool): boolean {
  return user.role === Role.Owner || tool.role === Role.Player;
}
