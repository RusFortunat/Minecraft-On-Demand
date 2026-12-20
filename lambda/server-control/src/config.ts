// The bot's settings: the fixed limits and timeouts, and what
// terraform/modules/server-control/main.tf puts in the environment.
import { DAY, HOUR, MINUTE } from "../../shared/time.ts";

// The units of time, for the bot's modules that read them from here
export { DAY, HOUR, MINUTE, MS_PER_SECOND } from "../../shared/time.ts";

/** After how long, in seconds, each alarm goes off. The runtime alarm depends on a setting: runtimeLimit(). */
export const AlarmLimit = {
  // The server is on, but not up. Later than the watchdog's own 15 minutes after
  // boot, so that it can report first; this alarm is for when there is no watchdog.
  Start: 20 * MINUTE,
  // The server is off, but its instance still exists.
  Stop: 10 * MINUTE,
  // The newest good backup is this old.
  Backup: 8 * DAY,
  // The server runs, but nobody has been online for this long. The watchdog
  // stops it after 10 minutes, so this means the watchdog has failed.
  Idle: HOUR,
} as const;

// An alarm that can come again and again, such as a wrong webhook secret or root
// activity, is posted at most once in this time.
export const ALARM_REPEAT_INTERVAL = HOUR;

/** How long the bot waits for the outside, in milliseconds. The Lambda has 25 seconds in all. */
export const Timeout = {
  // A command's AWS calls. Leaves time to post the answer and the alarm after it.
  Command: 12000,
  TelegramMessage: 8000,
  TelegramWebhook: 15000,
  Minecraft: 4000,
} as const;

// Telegram redelivers commands it could not deliver; don't act on old ones.
export const COMMAND_MAX_AGE = 5 * MINUTE;
// Texts from outside are cut to this, which fits a Telegram message.
export const MAX_TEXT_LENGTH = 1000;
export const MINECRAFT_PORT = 25565;

/** The AWS resources the bot works with */
export interface AwsNames {
  cluster: string;
  service: string;
  asg: string;
  volumeId: string;
  /** S3 bucket with the world's backups */
  backupBucket: string;
  /** SNS topic that emails urgent alarms */
  alarmTopic: string;
  /** The server's CloudWatch log group, for the MCP logs tool */
  logGroup: string;
  /** The monthly AWS budget and its account, for the MCP costs tool */
  budgetName: string;
  accountId: string;
}

export interface Config {
  playersGroup: string; // empty: no players' group
  controlGroup: string; // empty: no control room, its messages go to the players' group
  tokenParam: string;
  secretParam: string;
  stateParam: string;
  serverAddress: string;
  maxRuntimeHours: number;
  aws: AwsNames;
}

/** Read the settings. A missing one fails at once, not later with an odd AWS error. */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const get = (name: string) => {
    const value = env[name];
    if (value === undefined) throw new Error(`${name} is not set`);
    return value;
  };
  return {
    playersGroup: get("TELEGRAM_PLAYERS_GROUP_ID"),
    controlGroup: get("TELEGRAM_CONTROL_GROUP_ID"),
    tokenParam: get("TOKEN_PARAM"),
    secretParam: get("SECRET_PARAM"),
    stateParam: get("STATE_PARAM"),
    serverAddress: get("SERVER_ADDRESS"),
    maxRuntimeHours: Number(get("MAX_RUNTIME_HOURS")),
    aws: {
      cluster: get("ECS_CLUSTER"),
      service: get("ECS_SERVICE"),
      asg: get("ASG_NAME"),
      volumeId: get("VOLUME_ID"),
      backupBucket: get("BACKUP_BUCKET"),
      alarmTopic: get("ALARM_TOPIC_ARN"),
      logGroup: get("SERVER_LOG_GROUP"),
      budgetName: get("BUDGET_NAME"),
      accountId: get("BUDGET_ACCOUNT_ID"),
    },
  };
}

/** After how long, in seconds, the runtime alarm goes off: the watchdog stops at the
 *  maximum, the instance itself an hour later, and this is one more hour. */
export function runtimeLimit(config: Config): number {
  return (config.maxRuntimeHours + 2) * HOUR;
}
