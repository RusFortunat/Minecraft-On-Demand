// Switching the server on and off, asking it how it is, and running a command on
// it with the state, within a deadline. A command that hangs would otherwise be
// stopped with the Lambda, without an answer.
import type { Instance } from "./aws/instance.ts";
import { commandFor, type CommandName } from "./commands.ts";
import { Timeout } from "../config.ts";
import type { Context } from "../context.ts";
import { withState, type State } from "../state.ts";

/** How the server is, as /status tells it. An object instead of an enum, as Node can only strip types. */
export const ServerStatus = {
  Off: "off",
  ShuttingDown: "shuttingDown",
  Starting: "starting",
  Running: "running",
  NotAnswering: "notAnswering", // was up, but does not answer now
} as const;
export type ServerStatus = (typeof ServerStatus)[keyof typeof ServerStatus];

/** How a command went */
export const Outcome = {
  Done: "done",
  Failed: "failed",
  TimedOut: "timedOut",
} as const;
export type Outcome = (typeof Outcome)[keyof typeof Outcome];

export type ServerReport =
  | { status: typeof ServerStatus.Running; players: number }
  | { status: Exclude<ServerStatus, typeof ServerStatus.Running> };

export type Result =
  | { outcome: typeof Outcome.Done; answer: string }
  | { outcome: typeof Outcome.Failed; error: unknown }
  | { outcome: typeof Outcome.TimedOut };

export async function serverStatus(ctx: Context, state: State): Promise<ServerReport> {
  const instance = await ctx.aws.findInstance();
  if (!(await isOn(ctx))) return { status: instance ? ServerStatus.ShuttingDown : ServerStatus.Off };
  const players = await playersOnline(ctx, instance);
  if (players !== null) return { status: ServerStatus.Running, players };
  return { status: state.up ? ServerStatus.NotAnswering : ServerStatus.Starting };
}

/** Whether the server is supposed to run */
export async function isOn(ctx: Context): Promise<boolean> {
  return (await ctx.aws.serviceDesired()) > 0;
}

export async function setServer(ctx: Context, on: boolean) {
  await ctx.aws.setService(on ? 1 : 0);
  // ECS would start and remove the instance by itself, but takes longer.
  await ctx.aws.setCapacity(on ? 1 : 0);
}

export async function runCommand(ctx: Context, name: CommandName, now: number): Promise<Result> {
  const command = commandFor(name);
  const work = withState(ctx, (state) => command(ctx, state, now));
  try {
    const answer = await withDeadline(work, Timeout.Command);
    return answer === undefined ? { outcome: Outcome.TimedOut } : { outcome: Outcome.Done, answer };
  } catch (error) {
    return { outcome: Outcome.Failed, error };
  }
}

/** How many players are online; null if there is no instance or Minecraft does not answer */
export async function playersOnline(ctx: Context, instance: Instance | undefined): Promise<number | null> {
  if (!instance?.address) return null;
  return (await ctx.askPlayers(instance.address))?.online ?? null;
}

// --- Helpers -----------------------------------------------------------------

/** The promise's value, or undefined if it takes longer than the deadline. The work itself goes on. */
async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
