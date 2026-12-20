// Lambda loads only .mjs, .js or .cjs. Node runs the TypeScript behind it by
// itself, by stripping the types (NODE_OPTIONS in terraform/auth.tf).
export { handler } from "./main.ts";
