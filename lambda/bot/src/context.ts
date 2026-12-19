// What every part of the bot gets: its settings and the outside world. main.ts
// makes the real one, the tests a fake one.
import type { Aws } from "./aws.ts";
import type { Config } from "./config.ts";
import type { TelegramApi } from "./telegram.ts";

export interface Context {
  config: Config;
  aws: Aws;
  telegram: TelegramApi;
  /** How many players are online; null if Minecraft does not answer */
  countPlayers(address: string): Promise<number | null>;
  /** Seconds since 1970 */
  now(): number;
  log(text: string): void;
}
