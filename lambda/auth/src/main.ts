// Connects the authorization server to the real AWS and GitHub, with the settings
// that terraform/modules/auth/main.tf puts in the environment.
import { randomBytes } from "node:crypto";
import { MS_PER_SECOND } from "../../shared/time.ts";
import { readAuthConfig } from "./config.ts";
import type { AuthContext } from "./context.ts";
import { createAuthHandler } from "./handler.ts";
import { createAuthServices } from "./services.ts";

const config = readAuthConfig(process.env);

const ctx: AuthContext = {
  auth: config,
  services: createAuthServices(config),
  now: () => Date.now() / MS_PER_SECOND,
  log: (text) => console.log(text),
  random: (bytes) => randomBytes(bytes).toString("base64url"),
};

export const handler = createAuthHandler(ctx);
