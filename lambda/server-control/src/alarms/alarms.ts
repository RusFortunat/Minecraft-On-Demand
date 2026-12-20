// Alarms: abnormal events that need action. They ring in the control room and
// start with 🚨 ALARM. Escalated alarms, which cost money for nothing or may be a
// break-in, also go by email (the alarm topic, terraform/modules/alarms).
//
// Notifications of normal events are in ../telegram/messages.ts.
import { ALARM_REPEAT_INTERVAL } from "../config.ts";
import type { Context } from "../context.ts";
import { controlRoom, post } from "../telegram/messages.ts";
import { withState } from "../state.ts";

const ALARM_MARK = "🚨 ALARM:";
const EMAIL_SUBJECT = "Minecraft server alarm";

/** An alarm: rings in the control room */
export class Alarm {
  /** Its name in the bot's state and in emails */
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  /** Raise it. Return whether it got anywhere. */
  async raise(ctx: Context, text: string): Promise<boolean> {
    return post(ctx, controlRoom(ctx), `${ALARM_MARK} ${text}`, false);
  }

  /** Raise it, but at most once in ALARM_REPEAT_INTERVAL: for alarms that can come again and again */
  async raiseNowAndThen(ctx: Context, text: string) {
    const now = ctx.now();
    await withState(ctx, async (state) => {
      const times = state.alarm_times ?? {};
      if (now - (times[this.name] ?? 0) < ALARM_REPEAT_INTERVAL) {
        ctx.log(`alarm ${this.name} not repeated: ${text}`);
        return;
      }
      if (await this.raise(ctx, text)) state.alarm_times = { ...times, [this.name]: now };
    });
  }
}

/** An escalated alarm: rings in the control room, and also goes by email */
export class EscalatedAlarm extends Alarm {
  override async raise(ctx: Context, text: string): Promise<boolean> {
    const [posted, emailed] = await Promise.all([super.raise(ctx, text), this.email(ctx, text)]);
    return posted || emailed;
  }

  /** Email it through the alarm topic. Return whether that worked. */
  async email(ctx: Context, text: string): Promise<boolean> {
    try {
      await ctx.aws.sendEmail(`${EMAIL_SUBJECT}: ${this.name}`, `ALARM: ${text}`);
      ctx.log(`emailed alarm ${this.name}`);
      return true;
    } catch (error) {
      ctx.log(`alarm ${this.name} not emailed: ${error}`);
      return false;
    }
  }
}

/** Every alarm, and whether it is escalated */
export const Alarms = {
  // Found by the regular check (check.ts)
  Start: new Alarm("start"), // the server is on, but not up
  Stop: new EscalatedAlarm("stop"), // the server is off, but its instance still exists
  Runtime: new EscalatedAlarm("runtime"), // running longer than both automatic limits allow
  Backup: new Alarm("backup"), // no good backup for too long
  Idle: new EscalatedAlarm("idle"), // running with nobody online for too long
  // From AWS (events.ts, security.ts)
  OutOfMemory: new Alarm("outOfMemory"), // the container was killed for lack of memory
  // Escalated too, but AWS Budgets emails through the alarm topic itself.
  Budget: new Alarm("budget"), // the AWS costs passed the budget
  RootActivity: new EscalatedAlarm("rootActivity"), // somebody signed in or acted as the root user
  FailedSignIn: new Alarm("failedSignIn"), // a sign-in to the AWS console failed
  // Requests to the webhook (security.ts)
  WrongSecret: new Alarm("wrongSecret"), // somebody else knows the bot's address
  UnknownChat: new Alarm("unknownChat"), // the bot is in a chat it does not know
  // Commands (../telegram/requests.ts)
  CommandFailed: new Alarm("commandFailed"),
  CommandTimedOut: new Alarm("commandTimedOut"),
  // Sent by the watchdog, the boot script or the backup job
  Reported: new Alarm("reported"),
} as const;
