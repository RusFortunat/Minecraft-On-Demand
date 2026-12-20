# The public HTTPS address of the project: one HTTP API in front of both Lambdas.
#
#   POST /telegram                                ──> server control (lambda.tf): Telegram's webhook
#   ANY  /mcp                                     ──> server control: the MCP server (mcp.tf), for AI clients
#   GET  /.well-known/oauth-protected-resource... ──> server control: where to sign in for /mcp
#   ANY  /oauth/...                               ──> auth (auth.tf): sign-in through GitHub, tokens
#   GET  /.well-known/oauth-authorization-server  ──> auth: how to sign in
#   GET  /.well-known/jwks.json                   ──> auth: the public key that checks tokens
#
# Every route is throttled, so a flood is turned away before it runs a Lambda:
# the account allows only 10 Lambdas at once, shared by everything. Costs $1 per
# million requests, which rounds to $0 here.

locals {
  api_url            = aws_apigatewayv2_api.public.api_endpoint
  telegram_url       = "${local.api_url}/telegram"
  mcp_url            = "${local.api_url}/mcp"
  oauth_callback_url = "${local.api_url}/oauth/callback"

  # The MCP server's routes, in the server-control Lambda
  mcp_routes = ["ANY /mcp", "GET /.well-known/oauth-protected-resource", "GET /.well-known/oauth-protected-resource/mcp"]

  # The authorization server's routes
  auth_routes = ["ANY /oauth/{proxy+}", "GET /.well-known/oauth-authorization-server", "GET /.well-known/jwks.json"]
}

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
  dynamic "route_settings" {
    for_each = toset(concat(local.mcp_routes, local.auth_routes))

    content {
      route_key              = route_settings.value
      throttling_rate_limit  = 5
      throttling_burst_limit = 10
    }
  }

  depends_on = [aws_apigatewayv2_route.mcp, aws_apigatewayv2_route.auth]
}

# --- Telegram -> server control ---------------------------------------------
resource "aws_apigatewayv2_integration" "server_control" {
  api_id                 = aws_apigatewayv2_api.public.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.server_control.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "telegram" {
  api_id    = aws_apigatewayv2_api.public.id
  route_key = "POST /telegram"
  target    = "integrations/${aws_apigatewayv2_integration.server_control.id}"
}

# Telegram's webhook and the MCP server's routes
resource "aws_lambda_permission" "server_control_api" {
  statement_id  = "AllowHttpApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.server_control.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.public.execution_arn}/*/*"
}

# --- AI clients -> MCP server, in server control ----------------------------
resource "aws_apigatewayv2_route" "mcp" {
  for_each = toset(local.mcp_routes)

  api_id    = aws_apigatewayv2_api.public.id
  route_key = each.value
  target    = "integrations/${aws_apigatewayv2_integration.server_control.id}"
}

# --- Sign-in -> authorization server ----------------------------------------
resource "aws_apigatewayv2_integration" "auth" {
  api_id                 = aws_apigatewayv2_api.public.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.auth.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "auth" {
  for_each = toset(local.auth_routes)

  api_id    = aws_apigatewayv2_api.public.id
  route_key = each.value
  target    = "integrations/${aws_apigatewayv2_integration.auth.id}"
}

resource "aws_lambda_permission" "auth_api" {
  statement_id  = "AllowHttpApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.auth.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.public.execution_arn}/*/*"
}
