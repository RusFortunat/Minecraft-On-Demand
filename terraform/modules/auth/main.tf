# Authorization server: signs people in with GitHub and gives out tokens for the
# resources the caller lists, today the MCP server (server-control module). Its
# own Lambda, behind the public HTTP API (api module); code in lambda/auth/. It
# knows nothing of Minecraft, so it can serve other apps later. Its role is in
# roles.tf. See docs/authorization.md.

locals {
  name     = "${var.project_name}-auth"
  issuer   = var.api_url
  jwks_url = "${var.api_url}/.well-known/jwks.json"

  # Stored by hand (docs/authorization.md), so that it never ends up in Terraform's state
  github_secret_parameter = "/${var.project_name}/github-oauth-client-secret"
  key_parameter           = "/${var.project_name}/auth-signing-key"

  routes = [
    "ANY /oauth/{proxy+}",
    "GET /.well-known/oauth-authorization-server",
    "GET /.well-known/jwks.json",
  ]
}

data "aws_caller_identity" "current" {}

# The same packing as server control's: auth/ next to shared/
data "archive_file" "auth" {
  type        = "zip"
  output_path = "${path.module}/../../../lambda/auth/build/lambda.zip"

  dynamic "source" {
    for_each = setunion(
      fileset("${path.module}/../../../lambda", "auth/package.json"),
      fileset("${path.module}/../../../lambda", "auth/src/**"),
      fileset("${path.module}/../../../lambda", "shared/*.{ts,json}"),
    )
    content {
      content  = file("${path.module}/../../../lambda/${source.value}")
      filename = source.value
    }
  }
}

resource "aws_lambda_function" "auth" {
  function_name    = local.name
  description      = "OAuth authorization server: GitHub sign-in and tokens"
  role             = aws_iam_role.auth.arn
  runtime          = "nodejs22.x"
  handler          = "auth/src/index.handler"
  filename         = data.archive_file.auth.output_path
  source_code_hash = data.archive_file.auth.output_base64sha256
  timeout          = 25 # the HTTP API gives up after 30 seconds
  memory_size      = 256

  environment {
    variables = {
      # Runs the .ts files without a build, as in the server-control module
      NODE_OPTIONS         = "--experimental-strip-types --disable-warning=ExperimentalWarning"
      AUTH_ISSUER          = local.issuer
      AUTH_RESOURCES       = jsonencode(var.resources)
      AUTH_KEY_PARAM       = local.key_parameter
      AUTH_TOKENS_TABLE    = aws_dynamodb_table.auth_tokens.name
      GITHUB_CLIENT_ID     = var.github_oauth_client_id
      GITHUB_SECRET_PARAM  = local.github_secret_parameter
      AUTH_NOTIFY_FUNCTION = var.notify_function_name # posts "turned away" in the control room
    }
  }

  depends_on = [aws_cloudwatch_log_group.auth]
}

resource "aws_cloudwatch_log_group" "auth" {
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 14
}

# Signs every token. An Ed25519 key pair: only this Lambda can read the private key;
# the public key is published at /.well-known/jwks.json, so that the MCP server can
# check tokens but never make one. Ephemeral and write-only, so it is never saved in
# the state. Raise the version to make a new key: every token ever issued stops
# working, and everybody signs in again.
ephemeral "tls_private_key" "auth_key" {
  algorithm = "ED25519"
}

resource "aws_ssm_parameter" "auth_key" {
  name             = local.key_parameter
  type             = "SecureString"
  value_wo         = ephemeral.tls_private_key.auth_key.private_key_pem_pkcs8
  value_wo_version = 1
}

# Sign-in codes and refresh tokens that were used, so that each works only once.
# Entries remove themselves when the token would have expired anyway.
resource "aws_dynamodb_table" "auth_tokens" {
  name         = "${local.name}-used-tokens"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  ttl {
    attribute_name = "expires"
    enabled        = true
  }
}

# --- The public HTTP API ----------------------------------------------------
resource "aws_apigatewayv2_integration" "auth" {
  api_id                 = var.api_id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.auth.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "auth" {
  for_each = toset(local.routes)

  api_id    = var.api_id
  route_key = each.value
  target    = "integrations/${aws_apigatewayv2_integration.auth.id}"
}

resource "aws_lambda_permission" "auth_api" {
  statement_id  = "AllowHttpApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.auth.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${var.api_execution_arn}/*/*"
}
