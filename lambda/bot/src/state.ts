// What the bot remembers between calls, in an SSM parameter (terraform/lambda.tf).
import type { Context } from "./context.ts";

export interface State {
  /** When the server was switched on or off */
  started_at?: number;
  stopped_at?: number;
  /** Whether it has answered since it was switched on */
  up?: boolean;
  /** Alarms already sent, so that each is sent only once */
  alarms?: string[];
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
}

export function switchedOff(state: State, now: number) {
  Object.assign(state, { stopped_at: now, up: false });
  delete state.started_at;
}

export function cameUp(state: State, now: number) {
  state.up = true;
  state.started_at ??= now;
  delete state.stopped_at;
}
