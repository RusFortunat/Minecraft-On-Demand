# The Telegram bot: Telegram sends every command in the groups to POST /telegram,
# with a secret that the Lambda checks.

locals {
  telegram_url = "${var.api_url}/telegram"
}

# Only its version, which says when the token was changed: without decryption
# the state gets nothing but the encrypted value.
data "aws_ssm_parameter" "bot_token" {
  name            = local.bot_token_parameter
  with_decryption = false
}

resource "aws_apigatewayv2_route" "telegram" {
  api_id    = var.api_id
  route_key = "POST /telegram"
  target    = "integrations/${aws_apigatewayv2_integration.server_control.id}"
}

# Telegram sends this secret with every request; the Lambda rejects the rest.
# Ephemeral and write-only, so it is never saved in the state either.
ephemeral "random_password" "bot_secret" {
  length  = 64
  special = false # Telegram allows only letters, digits, _ and -
}

resource "aws_ssm_parameter" "bot_secret" {
  name             = local.bot_secret_parameter
  type             = "SecureString"
  value_wo         = ephemeral.random_password.bot_secret.result
  value_wo_version = 1 # raise to make a new secret
}

# Tells Telegram where to send the group's commands
resource "aws_lambda_invocation" "bot_webhook" {
  function_name = aws_lambda_function.server_control.function_name
  input         = jsonencode({ register_webhook = local.telegram_url })

  triggers = {
    token  = data.aws_ssm_parameter.bot_token.version
    secret = aws_ssm_parameter.bot_secret.version
  }

  # Ready to answer as soon as Telegram sends the first command
  depends_on = [
    aws_apigatewayv2_route.telegram,
    var.api_stage_id,
    aws_lambda_permission.server_control_api,
    aws_iam_role_policy.server_control,
  ]
}
