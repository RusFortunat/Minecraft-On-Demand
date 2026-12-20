// A fake outside world for the tests: AWS, Telegram and Minecraft in memory.
import type { Aws } from "../src/server/aws/aws.ts";
import type { Backup } from "../src/server/aws/backups.ts";
import type { Instance } from "../src/server/aws/instance.ts";
import type { Budget } from "../src/server/aws/reports.ts";
import { DAY, MINUTE, type Config } from "../src/config.ts";
import type { Context } from "../src/context.ts";
import { createHandler } from "../src/handler.ts";
import { HttpStatus, json } from "../../shared/http.ts";
import type { TelegramAnswer } from "../src/telegram/api.ts";

export const PLAYERS = "-100";
export const CONTROL = "-200";
export const NOW = Date.UTC(2026, 11, 21, 12) / 1000;

export class FakeAws implements Aws {
  now = NOW;
  desired = 0;
  capacity = 0;
  instanceAge: number | undefined; // seconds, undefined: no instance
  backupAge: number | undefined = DAY;
  volumeAge = 100 * DAY;
  parameters: Record<string, string> = { token: "T", secret: "S", state: "{}" };
  emails: { subject: string; text: string }[] = [];
  emailWorks = true;
  logLines: string[] = [];
  logQueries: { prefix: string; since: number; lines: number }[] = [];
  backups: Backup[] = [];
  spending: Budget = { limit: 25, actual: 7.5, forecast: 12, unit: "USD" };

  async serviceDesired() { return this.desired; }
  async setService(count: number) { this.desired = count; }
  async setCapacity(count: number) { this.capacity = count; }
  async findInstance(): Promise<Instance | undefined> {
    return this.instanceAge === undefined ? undefined : { launchedAt: this.now - this.instanceAge, address: "192.0.2.1" };
  }
  async newestBackup() { return this.backupAge === undefined ? undefined : this.now - this.backupAge; }
  async volumeCreated() { return this.now - this.volumeAge; }
  async getParameter(name: string) { return this.parameters[name]; }
  async putParameter(name: string, value: string) { this.parameters[name] = value; }
  async sendEmail(subject: string, text: string) {
    if (!this.emailWorks) throw new Error("AuthorizationError");
    this.emails.push({ subject, text });
  }
  async readLogs(prefix: string, since: number, lines: number) {
    this.logQueries.push({ prefix, since, lines });
    return this.logLines.slice(-lines);
  }
  async listBackups() { return this.backups; }
  async budget() { return this.spending; }
  /** The bot's state, as it saved it */
  get state() { return JSON.parse(this.parameters.state); }
}

export interface Sent {
  chat: string;
  text: string;
  silent: boolean;
}

/** The bot with a fake world around it, and helpers to drive it */
export class World {
  aws = new FakeAws();
  players: number | null = null; // what Minecraft answers
  playerNames: string[] = []; // who it names, of those online
  delivered = true; // whether Telegram accepts messages
  sent: Sent[] = [];
  telegramCalls: { token: string; method: string; body: Record<string, unknown> }[] = [];
  telegramAnswer: TelegramAnswer | Error | undefined; // for other methods than sendMessage
  logs: string[] = [];
  config: Config;
  ctx: Context;
  /** The server-control Lambda. Without an MCP server (mcp/fakes.ts has one), MCP requests get 404. */
  handler: ReturnType<typeof createHandler>;

  constructor(config: Partial<Config> = {}) {
    this.config = {
      playersGroup: PLAYERS, controlGroup: CONTROL, tokenParam: "token", secretParam: "secret",
      stateParam: "state", serverAddress: "mc.example.com", maxRuntimeHours: 12,
      aws: {
        cluster: "c", service: "s", asg: "a", volumeId: "vol", backupBucket: "backups", alarmTopic: "topic",
        logGroup: "/ecs/mc", budgetName: "monthly", accountId: "123",
      },
      ...config,
    };
    this.ctx = {
      config: this.config,
      aws: this.aws,
      telegram: async (token, method, body) => {
        this.telegramCalls.push({ token, method, body: body as Record<string, unknown> });
        if (method === "sendMessage") {
          const { chat_id, text, disable_notification } = body as { chat_id: string; text: string; disable_notification: boolean };
          this.sent.push({ chat: chat_id, text, silent: disable_notification });
          return { ok: this.delivered, description: this.delivered ? undefined : "Bad Request" };
        }
        if (this.telegramAnswer instanceof Error) throw this.telegramAnswer;
        return this.telegramAnswer ?? { ok: true };
      },
      askPlayers: async () => (this.players === null ? null : { online: this.players, names: this.playerNames }),
      now: () => this.aws.now,
      log: (text) => this.logs.push(text),
    };
    this.handler = createHandler(this.ctx, async () => json(HttpStatus.NotFound, { error: "not_found" }));
  }

  later(seconds: number) {
    this.aws.now += seconds;
  }

  laterMinutes(minutes: number) {
    this.later(minutes * MINUTE);
  }

  /** The texts sent to this chat since the last clear, joined */
  to(chat: string): string {
    return this.sent.filter((s) => s.chat === chat).map((s) => s.text).join(" ");
  }

  /** Send a command from Telegram; returns the status code */
  async send(
    text: string,
    { chat = PLAYERS, title = undefined as string | undefined, secret = "S", age = 0, from = { username: "anna" } } = {},
  ) {
    this.sent = [];
    const message = { chat: { id: Number(chat), title }, from, text, date: this.aws.now - age };
    const result = await this.handler({
      requestContext: {}, headers: { "x-telegram-bot-api-secret-token": secret },
      body: JSON.stringify({ message }),
    });
    return (result as { statusCode: number }).statusCode;
  }

  /** Send a command and return the answer in that chat */
  async ask(text: string, chat = PLAYERS) {
    await this.send(text, { chat });
    return this.to(chat);
  }

  /** Run the regular check and return what it sent anywhere */
  async check() {
    this.sent = [];
    await this.handler({ check: true });
    return this.sent.map((s) => s.text).join(" ");
  }

  /** Start the server and let it come up */
  async running(players = 0) {
    await this.send("/start");
    this.aws.instanceAge = 5 * MINUTE;
    this.players = players;
    await this.handler({ event: "up" });
  }
}
