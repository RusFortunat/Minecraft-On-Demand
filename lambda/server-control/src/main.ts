// Connects the bot and its MCP server to the real AWS, Telegram and Minecraft, with
// the settings that terraform/modules/server-control/main.tf and mcp.tf put in the
// environment.
import type { Fetch } from "../../shared/http.ts";
import { createAws } from "./server/aws/aws.ts";
import { MS_PER_SECOND, readConfig } from "./config.ts";
import type { Context } from "./context.ts";
import { createHandler } from "./handler.ts";
import { readMcpConfig, type McpContext } from "./mcp/config.ts";
import { createMcpHandler } from "./mcp/handler.ts";
import { jwksKeys } from "./mcp/access.ts";
import { askPlayers } from "./server/minecraft.ts";
import { telegramApi } from "./telegram/api.ts";

const config = readConfig(process.env);
const mcpConfig = readMcpConfig(process.env);

const ctx: Context = {
  config,
  aws: createAws(config.aws),
  telegram: telegramApi,
  askPlayers: (address) => askPlayers(address),
  now: () => Date.now() / MS_PER_SECOND,
  log: (text) => console.log(text),
};

const mcpCtx: McpContext = {
  ...ctx,
  mcp: mcpConfig,
  findKey: jwksKeys(mcpConfig.jwksUrl, fetch as unknown as Fetch, ctx.now),
};

export const handler = createHandler(ctx, createMcpHandler(mcpCtx));
