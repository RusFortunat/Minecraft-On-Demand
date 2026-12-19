// The alarms the regular check (check.ts) looks for: abnormal states that need
// action, which no other part can report, as it never started or has failed.
import type { Instance } from "./aws.ts";
import { AlarmLimit, DAY, HOUR, MINUTE, runtimeLimit } from "./config.ts";
import type { Context } from "./context.ts";
import type { State } from "./state.ts";

// How alarm texts start, also those from the watchdog, the boot script and the backup job.
export const ALARM = "ALARM";

/** The alarms, by the names kept in the state. An object instead of an enum, as Node can only strip types. */
export const AlarmName = {
  Start: "start", // the server is on, but not up
  Stop: "stop", // the server is off, but its instance still exists
  Runtime: "runtime", // running longer than both automatic limits allow
  Backup: "backup", // no good backup for too long
} as const;
export type AlarmName = (typeof AlarmName)[keyof typeof AlarmName];

export interface Alarm {
  name: AlarmName;
  /** Whether it applies now */
  active: boolean;
  text: string;
}

/** What the check found out about the server */
export interface Findings {
  state: State;
  on: boolean;
  instance: Instance | undefined;
  now: number;
}

/** Every alarm, and whether it applies now. Each is checked on its own, so several can apply. */
export async function alarms(ctx: Context, { state, on, instance, now }: Findings): Promise<Alarm[]> {
  const maxRuntime = runtimeLimit(ctx.config);
  const backupAge = now - (await newestBackup(ctx));
  return [
    {
      name: AlarmName.Start,
      active: on && !state.up && now - state.started_at! > AlarmLimit.Start,
      text: `${ALARM}: the server is still not up after ${AlarmLimit.Start / MINUTE} minutes. `
        + (instance ? "Its instance is running, but Minecraft does not answer."
          : "AWS has not started an instance, maybe because none is free. It keeps trying.")
        + " Send /stop to give up.",
    },
    {
      name: AlarmName.Stop,
      active: !on && instance !== undefined && now - state.stopped_at! > AlarmLimit.Stop,
      text: `${ALARM}: the server was stopped more than ${AlarmLimit.Stop / MINUTE} minutes ago, but its instance `
        + "still exists and costs money. I'm trying to remove it again; please check the AWS console.",
    },
    {
      name: AlarmName.Runtime,
      active: on && instance !== undefined && now - instance.launchedAt > maxRuntime,
      text: `${ALARM}: the server has been running for more than ${maxRuntime / HOUR} hours, `
        + "so the automatic stop has failed. Send /stop when nobody is playing.",
    },
    {
      name: AlarmName.Backup,
      active: backupAge > AlarmLimit.Backup,
      text: `${ALARM}: there has been no good backup of the world for more than ${AlarmLimit.Backup / DAY} days.`,
    },
  ];
}

// --- Helpers -----------------------------------------------------------------

/** When the newest good backup was made; the volume's age if there is none yet, so
 *  that a new setup has time for the first one */
async function newestBackup(ctx: Context): Promise<number> {
  return (await ctx.aws.newestBackup()) ?? (await ctx.aws.volumeCreated());
}
