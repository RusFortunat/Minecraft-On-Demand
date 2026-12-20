# MCP server: lets AI clients (Claude, ChatGPT, Cursor, ...) start, stop and check
# the server for the people in `mcp_users`. It is a layer on the Telegram bot's
# commands, so it runs in the server-control Lambda (lambda.tf); code in
# lambda/server-control/src/mcp/. People sign in at the authorization server
# (auth.tf), and the MCP server only checks the tokens with its public key. See
# docs/mcp.md.

locals {
  # The MCP server's settings in the server-control Lambda (lambda/server-control/src/mcp/config.ts)
  mcp_environment = {
    MCP_BASE_URL    = local.api_url
    MCP_AUTH_SERVER = local.auth_issuer
    MCP_JWKS_URL    = local.auth_jwks_url
    MCP_USERS       = jsonencode(var.mcp_users)
  }

  # What the authorization server gives out tokens for (auth.tf): whoever has a role
  # in mcp_users may sign in; the role itself is the MCP server's business.
  mcp_resource = {
    url   = local.mcp_url
    name  = "the Minecraft server"
    scope = "minecraft"
    users = keys(var.mcp_users)
  }
}
