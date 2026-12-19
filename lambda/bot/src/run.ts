// Runs a command with the state, within a deadline, and says how it went. A
// command that hangs would otherwise be stopped with the Lambda, without an answer.
import type { Command } from "./commands.ts";
import { Timeout } from "./config.ts";
import type { Context } from "./context.ts";
import { withState } from "./state.ts";

/** How a command went. An object instead of an enum, as Node can only strip types. */
export const Outcome = {
  Done: "done",
  Failed: "failed",
  TimedOut: "timedOut",
} as const;
export type Outcome = (typeof Outcome)[keyof typeof Outcome];

export type Result =
  | { outcome: typeof Outcome.Done; answer: string }
  | { outcome: typeof Outcome.Failed; error: unknown }
  | { outcome: typeof Outcome.TimedOut };

export async function runCommand(ctx: Context, command: Command, now: number): Promise<Result> {
  const work = withState(ctx, (state) => command(ctx, state, now));
  try {
    const answer = await withDeadline(work, Timeout.Command);
    return answer === undefined ? { outcome: Outcome.TimedOut } : { outcome: Outcome.Done, answer };
  } catch (error) {
    return { outcome: Outcome.Failed, error };
  }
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
