# The public HTTPS address of the project: one HTTP API in front of both Lambdas.
# Each module adds its own routes:
#
#   POST /telegram                                ──> server control: Telegram's webhook
#   ANY  /mcp                                     ──> server control: the MCP server, for AI clients
#   GET  /.well-known/oauth-protected-resource... ──> server control: where to sign in for /mcp
#   ANY  /oauth/...                               ──> auth: sign-in through GitHub, tokens
#   GET  /.well-known/oauth-authorization-server  ──> auth: how to sign in
#   GET  /.well-known/jwks.json                   ──> auth: the public key that checks tokens
#
# Every route is throttled, so a flood is turned away before it runs a Lambda:
# the account allows only 10 Lambdas at once, shared by everything. Costs $1 per
# million requests, which rounds to $0 here.

resource "aws_apigatewayv2_api" "public" {
  name          = var.project_name
  description   = "Telegram webhook and MCP server"
  protocol_type = "HTTP"

  # AI clients that run in a browser call the MCP server from their own page. Any
  # page may: a browser never adds the access token by itself, so only somebody in
  # mcp_users who signed in on that page gets further than the sign-in. The ANY
  # routes pass the preflight OPTIONS on to their Lambda, which answers 204, and
  # the API adds these headers to every answer. No cookies cross over.
  cors_configuration {
    allow_origins  = ["*"]
    allow_methods  = ["GET", "POST", "DELETE"]
    allow_headers  = ["authorization", "content-type", "mcp-protocol-version", "mcp-method", "mcp-name", "mcp-session-id", "last-event-id"]
    expose_headers = ["www-authenticate", "mcp-protocol-version"]
    max_age        = 86400
  }
}

resource "aws_apigatewayv2_stage" "public" {
  api_id      = aws_apigatewayv2_api.public.id
  name        = "$default"
  auto_deploy = true

  # The Telegram webhook: far more than the groups need.
  default_route_settings {
    throttling_rate_limit  = 2
    throttling_burst_limit = 5
  }

  # An AI client makes a few requests per tool call and per sign-in. The account
  # allows only 10 Lambdas at once, so these leave room for Telegram and the checks.
  # The routes come from the modules that made them, so they exist by now.
  dynamic "route_settings" {
    for_each = toset(var.client_routes)

    content {
      route_key              = route_settings.value
      throttling_rate_limit  = 5
      throttling_burst_limit = 10
    }
  }
}
