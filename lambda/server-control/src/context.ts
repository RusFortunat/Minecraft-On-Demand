// What every part of the bot gets: its settings and the outside world. main.ts
// makes the real one, the tests a fake one.
import type { Aws } from "./server/aws/aws.ts";
import type { Config } from "./config.ts";
import type { Players } from "./server/minecraft.ts";
import type { TelegramApi } from "./telegram/api.ts";

export interface Context {
  config: Config;
  aws: Aws;
  telegram: TelegramApi;
  /** Who is online at this address; null if Minecraft does not answer */
  askPlayers(address: string): Promise<Players | null>;
  /** Seconds since 1970 */
  now(): number;
  log(text: string): void;
}
