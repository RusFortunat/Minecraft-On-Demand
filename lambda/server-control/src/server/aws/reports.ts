// What the server did and what it costs: its logs in CloudWatch and the monthly
// AWS budget, for the MCP logs and costs tools.
import { BudgetsClient, DescribeBudgetCommand } from "@aws-sdk/client-budgets";
import { CloudWatchLogsClient, FilterLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { MS_PER_SECOND } from "../../../../shared/time.ts";
import type { AwsNames } from "../../config.ts";

// AWS Budgets has a single endpoint, in us-east-1.
const BUDGETS_REGION = "us-east-1";
// FilterLogEvents answers in pages; this many is plenty for 200 lines.
const MAX_LOG_PAGES = 10;
// The budget's currency, if AWS names none
const DEFAULT_UNIT = "USD";

export interface Budget {
  limit: number;
  actual: number;
  forecast: number | undefined;
  unit: string;
}

export interface ReportCalls {
  /** The newest lines of a stream of the server's log group, oldest first */
  readLogs(streamPrefix: string, since: number, lines: number): Promise<string[]>;
  /** This month's spending against the budget */
  budget(): Promise<Budget>;
}

export function reportCalls(names: AwsNames): ReportCalls {
  const logs = new CloudWatchLogsClient();
  const budgets = new BudgetsClient({ region: BUDGETS_REGION });

  return {
    async readLogs(streamPrefix, since, lines) {
      const found: string[] = [];
      let nextToken: string | undefined;
      for (let page = 0; page < MAX_LOG_PAGES; page++) {
        const answer = await logs.send(new FilterLogEventsCommand({
          logGroupName: names.logGroup, logStreamNamePrefix: streamPrefix,
          startTime: Math.floor(since * MS_PER_SECOND), nextToken,
        }));
        found.push(...(answer.events ?? []).map((e) => (e.message ?? "").trimEnd()));
        nextToken = answer.nextToken;
        if (!nextToken) break;
      }
      return found.slice(-lines);
    },

    async budget() {
      const { Budget } = await budgets.send(new DescribeBudgetCommand({ AccountId: names.accountId, BudgetName: names.budgetName }));
      const spend = Budget?.CalculatedSpend;
      return {
        limit: Number(Budget?.BudgetLimit?.Amount ?? 0),
        actual: Number(spend?.ActualSpend?.Amount ?? 0),
        forecast: spend?.ForecastedSpend ? Number(spend.ForecastedSpend.Amount) : undefined,
        unit: Budget?.BudgetLimit?.Unit ?? DEFAULT_UNIT,
      };
    },
  };
}
