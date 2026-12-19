// Connects the bot to the real AWS, Telegram and Minecraft, with the settings
// that terraform/lambda.tf puts in the environment.
import { createAws } from "./aws.ts";
import { MS_PER_SECOND, readConfig } from "./config.ts";
import type { Context } from "./context.ts";
import { createHandler } from "./handler.ts";
import { countPlayers } from "./minecraft.ts";
import { telegramApi } from "./telegram.ts";

const config = readConfig(process.env);

const ctx: Context = {
  config,
  aws: createAws(config.aws),
  telegram: telegramApi,
  countPlayers: (address) => countPlayers(address),
  now: () => Date.now() / MS_PER_SECOND,
  log: (text) => console.log(text),
};

export const handler = createHandler(ctx);
