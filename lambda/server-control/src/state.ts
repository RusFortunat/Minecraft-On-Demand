// What the bot remembers between calls, in an SSM parameter
// (terraform/modules/server-control/main.tf).
import type { Context } from "./context.ts";

export interface State {
  /** When the server was switched on or off */
  started_at?: number;
  stopped_at?: number;
  /** Whether it has answered since it was switched on */
  up?: boolean;
  /** Since when nobody has been online, while it runs */
  empty_since?: number;
  /** The regular check's alarms that are active and sent, so that each is sent only once */
  alarms?: string[];
  /** When an alarm that can come again and again was last posted */
  alarm_times?: Record<string, number>;
  /** Unknown chats already reported, so that each is reported once */
  unknown_chats?: string[];
}

/** Run this with the state, and save the state if it changed. */
export async function withState<T>(ctx: Context, work: (state: State) => Promise<T>): Promise<T> {
  const { aws, config } = ctx;
  const state: State = JSON.parse(await aws.getParameter(config.stateParam));
  const before = JSON.stringify(state);
  const result = await work(state);
  if (JSON.stringify(state) !== before) await aws.putParameter(config.stateParam, JSON.stringify(state));
  return result;
}

export function switchedOn(state: State, now: number) {
  Object.assign(state, { started_at: now, up: false });
  delete state.stopped_at;
  delete state.empty_since;
}

export function switchedOff(state: State, now: number) {
  Object.assign(state, { stopped_at: now, up: false });
  delete state.started_at;
  delete state.empty_since;
}

export function cameUp(state: State, now: number) {
  state.up = true;
  state.started_at ??= now;
  delete state.stopped_at;
}
