// The commands, the same for the Telegram bot and the MCP server: each gets the
// state, may change it, and returns the answer.
import { MINUTE } from "../config.ts";
import type { Context } from "../context.ts";
import { isOn, serverStatus, ServerStatus, setServer, type ServerReport } from "./server.ts";
import { switchedOff, switchedOn, type State } from "../state.ts";

/** The commands there are. In Telegram they start with a slash: /start */
export const CommandName = {
  Start: "start",
  Stop: "stop",
  Status: "status",
} as const;
export type CommandName = (typeof CommandName)[keyof typeof CommandName];

// How a command starts in Telegram, and how it may name the bot: /start@my_bot
const SLASH = "/";
const BOT_SUFFIX = "@";

export type Command = (ctx: Context, state: State, now: number) => Promise<string>;

/** The command a Telegram text starts with, also as /start@my_bot */
export function findCommand(text: string): CommandName | undefined {
  const word = text.trim().split(/\s+/)[0].split(BOT_SUFFIX)[0].toLowerCase();
  if (!word.startsWith(SLASH)) return undefined;
  const name = word.slice(SLASH.length);
  return Object.values(CommandName).find((known) => known === name);
}

/** The function that carries out a command */
export function commandFor(name: CommandName): Command {
  switch (name) {
    case CommandName.Start:
      return start;
    case CommandName.Stop:
      return stop;
    case CommandName.Status:
      return status;
  }
}

export async function start(ctx: Context, state: State, now: number): Promise<string> {
  if (await isOn(ctx)) return status(ctx, state, now);
  await setServer(ctx, true);
  switchedOn(state, now);
  return "Starting the server. This takes a few minutes, I'll post here when it is ready.";
}

export async function stop(ctx: Context, state: State, now: number): Promise<string> {
  const server = await serverStatus(ctx, state);
  switch (server.status) {
    case ServerStatus.Off:
    case ServerStatus.ShuttingDown:
      return describe(ctx, state, now, server);
    case ServerStatus.NotAnswering:
      return "Not stopping: the server does not answer, so I can't tell if somebody is playing. "
        + "If it has crashed, it stops by itself in about 10 minutes.";
    case ServerStatus.Running:
      if (server.players > 0) {
        return `Not stopping: ${server.players} ${server.players === 1 ? "player is" : "players are"} online.`;
      }
      break;
    case ServerStatus.Starting:
      break;
  }
  await setServer(ctx, false);
  switchedOff(state, now);
  return "Stopping the server. The world is being saved.";
}

export async function status(ctx: Context, state: State, now: number): Promise<string> {
  return describe(ctx, state, now, await serverStatus(ctx, state));
}

// --- Helpers -----------------------------------------------------------------

/** The answer that tells how the server is */
function describe(ctx: Context, state: State, now: number, server: ServerReport): string {
  switch (server.status) {
    case ServerStatus.Off:
      return "The server is off. Send /start to start it.";
    case ServerStatus.ShuttingDown:
      return "The server is shutting down.";
    case ServerStatus.Starting:
      return `The server is starting, since ${Math.floor((now - (state.started_at ?? now)) / MINUTE)} min.`;
    case ServerStatus.Running:
      return `The server is running at ${ctx.config.serverAddress}. Players online: ${server.players}.`;
    case ServerStatus.NotAnswering:
      return "The server is on, but does not answer right now.";
  }
}
