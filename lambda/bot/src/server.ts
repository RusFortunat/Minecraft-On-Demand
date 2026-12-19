// Switching the server on and off, and asking it how it is.
import type { Instance } from "./aws.ts";
import type { Context } from "./context.ts";
import type { State } from "./state.ts";

/** How the server is, as /status tells it. An object instead of an enum, as Node can only strip types. */
export const ServerStatus = {
  Off: "off",
  ShuttingDown: "shuttingDown",
  Starting: "starting",
  Running: "running",
  NotAnswering: "notAnswering", // was up, but does not answer now
} as const;
export type ServerStatus = (typeof ServerStatus)[keyof typeof ServerStatus];

export type ServerReport =
  | { status: typeof ServerStatus.Running; players: number }
  | { status: Exclude<ServerStatus, typeof ServerStatus.Running> };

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

// --- Helpers -----------------------------------------------------------------

/** How many players are online; null if there is no instance or Minecraft does not answer */
export async function playersOnline(ctx: Context, instance: Instance | undefined): Promise<number | null> {
  return instance?.address ? ctx.countPlayers(instance.address) : null;
}
