// Notifications: normal events, such as answers to commands, the server being up
// or stopping. They arrive without a sound, except for an answer or "server is up"
// that somebody is waiting for. Alarms are in ../alarms/alarms.ts.
//
// The players' group gets only the answers to its own commands and the server
// being up. The control room gets everything. Without a control room, its
// messages go to the players' group.
import type { Context } from "../context.ts";
import { sendMessage } from "./api.ts";

/** A normal event, for the control room, without a sound */
export function notify(ctx: Context, text: string): Promise<boolean> {
  return post(ctx, controlRoom(ctx), text, true);
}

/** The server is up: rings in the players' group, who wait for it to join */
export async function serverUp(ctx: Context) {
  const text = `The server is up: ${ctx.config.serverAddress}`;
  await Promise.all(groups(ctx).map((chat) => post(ctx, chat, text, chat !== ctx.config.playersGroup)));
}

/** The server is off: its instance is gone, after any kind of stop. Control room only. */
export function serverOff(ctx: Context): Promise<boolean> {
  return notify(ctx, "The server is off: its instance is removed.");
}

/** Answer a command in its group. The control room sees the players' commands too. */
export async function answer(ctx: Context, chat: string, command: string, who: string, text: string) {
  await post(ctx, chat, text, false);
  if (chat !== controlRoom(ctx)) await notify(ctx, `Players' group, ${command} by ${who}:\n${text}`);
}

// --- Helpers, also for alarms/ -----------------------------------------------

/** Both groups, each once */
export function groups(ctx: Context): string[] {
  const { playersGroup, controlGroup } = ctx.config;
  return [...new Set([playersGroup, controlGroup].filter(Boolean))];
}

export function controlRoom(ctx: Context): string {
  return ctx.config.controlGroup || ctx.config.playersGroup;
}

/** Post a text in one chat. Return whether it got there. */
export async function post(ctx: Context, chat: string, text: string, silent: boolean): Promise<boolean> {
  ctx.log(`message${silent ? " (silent)" : ""}: ${text}`);
  if (!chat) {
    ctx.log("not sent: no Telegram group is configured");
    return false;
  }
  return sendMessage(ctx, chat, text, silent);
}
