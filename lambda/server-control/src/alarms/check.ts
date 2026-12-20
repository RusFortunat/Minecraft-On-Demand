// The regular check, every 5 minutes: brings the state up to date, and raises
// each alarm that applies once. These are failures that no other part can report,
// as it never started or has failed.
import { Alarms, type Alarm } from "./alarms.ts";
import type { Instance } from "../server/aws/instance.ts";
import { AlarmLimit, DAY, HOUR, MINUTE, runtimeLimit } from "../config.ts";
import type { Context } from "../context.ts";
import { isOn, playersOnline } from "../server/server.ts";
import { switchedOff, switchedOn, withState, type State } from "../state.ts";

/** An alarm the check looks for */
interface CheckedAlarm {
  alarm: Alarm;
  /** Whether it applies now */
  active: boolean;
  text: string;
}

/** What the check found out about the server */
interface Findings {
  state: State;
  on: boolean;
  instance: Instance | undefined;
  now: number;
}

export async function check(ctx: Context) {
  const now = ctx.now();
  await withState(ctx, async (state) => {
    const on = await isOn(ctx);
    const instance = await ctx.aws.findInstance();

    // The server can also be switched on or off by hand or by the watchdog.
    if (on && state.started_at === undefined) switchedOn(state, now);
    else if (!on && state.stopped_at === undefined) switchedOff(state, now);
    if (on) countPlayers(state, await playersOnline(ctx, instance), now);

    const active = (await checkedAlarms(ctx, { state, on, instance, now })).filter((a) => a.active);
    if (active.some((a) => a.alarm === Alarms.Stop)) await ctx.aws.setCapacity(0); // try to remove the instance again

    // An alarm that could not be delivered is tried again at the next check.
    const sent = state.alarms ?? [];
    state.alarms = [];
    for (const { alarm, text } of active) {
      if (sent.includes(alarm.name) || await alarm.raise(ctx, text)) state.alarms.push(alarm.name);
    }
  });
}

/** Every alarm the check looks for, and whether it applies now. Each is checked on its own, so several can apply. */
async function checkedAlarms(ctx: Context, { state, on, instance, now }: Findings): Promise<CheckedAlarm[]> {
  const maxRuntime = runtimeLimit(ctx.config);
  const backupAge = now - (await newestBackup(ctx));
  return [
    {
      alarm: Alarms.Start,
      active: on && !state.up && now - state.started_at! > AlarmLimit.Start,
      text: `the server is still not up after ${AlarmLimit.Start / MINUTE} minutes. `
        + (instance ? "Its instance is running, but Minecraft does not answer."
          : "AWS has not started an instance, maybe because none is free. It keeps trying.")
        + " Send /stop to give up.",
    },
    {
      alarm: Alarms.Stop,
      active: !on && instance !== undefined && now - state.stopped_at! > AlarmLimit.Stop,
      text: `the server was stopped more than ${AlarmLimit.Stop / MINUTE} minutes ago, but its instance `
        + "still exists and costs money. I'm trying to remove it again; please check the AWS console.",
    },
    {
      alarm: Alarms.Runtime,
      active: on && instance !== undefined && now - instance.launchedAt > maxRuntime,
      text: `the server has been running for more than ${maxRuntime / HOUR} hours, `
        + "so the automatic stop has failed. Send /stop when nobody is playing.",
    },
    {
      alarm: Alarms.Backup,
      active: backupAge > AlarmLimit.Backup,
      text: `there has been no good backup of the world for more than ${AlarmLimit.Backup / DAY} days.`,
    },
    {
      alarm: Alarms.Idle,
      active: on && state.empty_since !== undefined && now - state.empty_since > AlarmLimit.Idle,
      text: `the server has been running with nobody online for more than ${AlarmLimit.Idle / MINUTE} minutes, `
        + "so the watchdog's idle stop has failed and it costs money for nothing. Send /stop.",
    },
  ];
}

// --- Helpers -----------------------------------------------------------------

/** Remember whether the server is up, and since when nobody is online. Null: it does not answer. */
function countPlayers(state: State, players: number | null, now: number) {
  if (players === null) return;
  state.up = true;
  if (players > 0) delete state.empty_since;
  else state.empty_since ??= now;
}

/** When the newest good backup was made; the volume's age if there is none yet, so
 *  that a new setup has time for the first one */
async function newestBackup(ctx: Context): Promise<number> {
  return (await ctx.aws.newestBackup()) ?? (await ctx.aws.volumeCreated());
}
