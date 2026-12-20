// All the AWS calls of the bot and the MCP server, as one object on the context,
// so that the tests can swap it for a fake. Each group is in its own file. The SDK
// comes with the Lambda runtime, so it is not in the zip.
import type { AwsNames } from "../../config.ts";
import { backupCalls, type BackupCalls } from "./backups.ts";
import { botCalls, type BotCalls } from "./bot.ts";
import { instanceCalls, type InstanceCalls } from "./instance.ts";
import { reportCalls, type ReportCalls } from "./reports.ts";

export type Aws = InstanceCalls & BackupCalls & BotCalls & ReportCalls;

export function createAws(names: AwsNames): Aws {
  return { ...instanceCalls(names), ...backupCalls(names), ...botCalls(names), ...reportCalls(names) };
}
