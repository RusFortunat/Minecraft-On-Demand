// The regular check, every 5 minutes: brings the state up to date, and posts
// each alarm that applies (alarms.ts) once in the control room.
import { AlarmName, alarms } from "./alarms.ts";
import type { Context } from "./context.ts";
import { alarm } from "./messages.ts";
import { isOn, playersOnline } from "./server.ts";
import { switchedOff, switchedOn, withState } from "./state.ts";

export async function check(ctx: Context) {
  const now = ctx.now();
  await withState(ctx, async (state) => {
    const on = await isOn(ctx);
    const instance = await ctx.aws.findInstance();

    // The server can also be switched on or off by hand or by the watchdog.
    if (on && state.started_at === undefined) switchedOn(state, now);
    else if (!on && state.stopped_at === undefined) switchedOff(state, now);
    if (on && !state.up) state.up = (await playersOnline(ctx, instance)) !== null;

    const active = (await alarms(ctx, { state, on, instance, now })).filter((a) => a.active);
    if (active.some((a) => a.name === AlarmName.Stop)) await ctx.aws.setCapacity(0); // try to remove the instance again

    // An alarm that could not be delivered is tried again at the next check.
    const sent = state.alarms ?? [];
    state.alarms = [];
    for (const { name, text } of active) {
      if (sent.includes(name) || await alarm(ctx, text)) state.alarms.push(name);
    }
  });
}
