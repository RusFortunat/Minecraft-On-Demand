# Authorization server: signs people in with GitHub and gives out tokens for the
# resources listed here, today the MCP server (mcp.tf). Its own Lambda, behind the
# public HTTP API (apigateway.tf); code in lambda/auth/. It knows nothing of
# Minecraft, so it can serve other apps later. See docs/authorization.md.

locals {
  auth_name     = "${var.project_name}-auth"
  auth_issuer   = local.api_url
  auth_jwks_url = "${local.api_url}/.well-known/jwks.json"

  # Stored by hand (docs/authorization.md), so that it never ends up in Terraform's state
  github_secret_parameter = "/${var.project_name}/github-oauth-client-secret"
  auth_key_parameter      = "/${var.project_name}/auth-signing-key"

  # Who gets tokens for what. Add a resource here to sign people in for another app.
  auth_resources = [local.mcp_resource]
}

# The same packing as server control's (lambda.tf): auth/ next to shared/
data "archive_file" "auth" {
  type        = "zip"
  output_path = "${path.module}/../lambda/auth/build/lambda.zip"

  dynamic "source" {
    for_each = setunion(
      fileset("${path.module}/../lambda", "auth/package.json"),
      fileset("${path.module}/../lambda", "auth/src/**"),
      fileset("${path.module}/../lambda", "shared/*.{ts,json}"),
    )
    content {
      content  = file("${path.module}/../lambda/${source.value}")
      filename = source.value
    }
  }
}

resource "aws_lambda_function" "auth" {
  function_name    = local.auth_name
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
      NODE_OPTIONS         = local.lambda_environment.NODE_OPTIONS
      AUTH_ISSUER          = local.auth_issuer
      AUTH_RESOURCES       = jsonencode(local.auth_resources)
      AUTH_KEY_PARAM       = local.auth_key_parameter
      AUTH_TOKENS_TABLE    = aws_dynamodb_table.auth_tokens.name
      GITHUB_CLIENT_ID     = var.github_oauth_client_id
      GITHUB_SECRET_PARAM  = local.github_secret_parameter
      AUTH_NOTIFY_FUNCTION = local.server_control_name # posts "turned away" in the control room
    }
  }

  depends_on = [aws_cloudwatch_log_group.auth]
}

resource "aws_cloudwatch_log_group" "auth" {
  name              = "/aws/lambda/${local.auth_name}"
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
  name             = local.auth_key_parameter
  type             = "SecureString"
  value_wo         = ephemeral.tls_private_key.auth_key.private_key_pem_pkcs8
  value_wo_version = 1
}

# Sign-in codes and refresh tokens that were used, so that each works only once.
# Entries remove themselves when the token would have expired anyway.
resource "aws_dynamodb_table" "auth_tokens" {
  name         = "${local.auth_name}-used-tokens"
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
