// What every part of the authorization server gets: its settings and the outside
// world. main.ts makes the real one, the tests a fake one.
import type { Fetch } from "../../shared/http.ts";
import type { AuthConfig } from "./config.ts";

export interface AuthServices {
  /** Mark a one-time token as used. False if it was used before. Expires: seconds since 1970. */
  useOnce(id: string, expires: number): Promise<boolean>;
  /** Tell the owner, e.g. that somebody was turned away */
  notify(text: string): Promise<void>;
  /** A secret from SSM, read once per Lambda instance */
  secret(name: string): Promise<string>;
  /** GitHub, and clients' metadata documents */
  fetch: Fetch;
}

export interface AuthContext {
  auth: AuthConfig;
  services: AuthServices;
  /** Seconds since 1970 */
  now(): number;
  log(text: string): void;
  /** Random bytes, as base64url */
  random(bytes: number): string;
}
