# MCP server: lets AI clients (Claude, ChatGPT, Cursor, ...) start, stop and check
# the server for the people in `mcp_users`. It is a layer on the Telegram bot's
# commands, so it runs in this Lambda; code in lambda/server-control/src/mcp/.
# People sign in at the authorization server (auth module), and the MCP server
# only checks the tokens with its public key. See docs/mcp.md.

locals {
  mcp_url = "${var.api_url}/mcp"

  # The MCP server's settings in the Lambda (lambda/server-control/src/mcp/config.ts)
  mcp_environment = {
    MCP_BASE_URL    = var.api_url
    MCP_AUTH_SERVER = var.auth_issuer
    MCP_JWKS_URL    = var.auth_jwks_url
    MCP_USERS       = jsonencode(var.mcp_users)
  }

  mcp_routes = [
    "ANY /mcp",
    "GET /.well-known/oauth-protected-resource",
    "GET /.well-known/oauth-protected-resource/mcp",
  ]
}

resource "aws_apigatewayv2_route" "mcp" {
  for_each = toset(local.mcp_routes)

  api_id    = var.api_id
  route_key = each.value
  target    = "integrations/${aws_apigatewayv2_integration.server_control.id}"
}
