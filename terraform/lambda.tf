# Telegram bot: a Lambda behind a small public HTTP API that Telegram calls for
# every command, and a schedule that looks for failures. Code in lambda/bot/.

locals {
  # By name, because the watchdog and the instance, which the Lambda depends on,
  # need it too.
  bot_name = "${var.project_name}-bot"

  # Stored by hand (README), so that it never ends up in Terraform's state
  bot_token_parameter  = "/${var.project_name}/telegram-bot-token"
  bot_secret_parameter = "/${var.project_name}/telegram-webhook-secret"
}

# Only its version, which says when the token was changed: without decryption
# the state gets nothing but the encrypted value.
data "aws_ssm_parameter" "bot_token" {
  name            = local.bot_token_parameter
  with_decryption = false
}

# --- Connecting Telegram to the Lambda --------------------------------------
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

# Tells Telegram where to send the group's commands. The Lambda does it, as the
# only one that can read the token. Runs again when the address, the token or
# the secret changes.
resource "aws_lambda_invocation" "bot_webhook" {
  function_name = aws_lambda_function.bot.function_name
  input         = jsonencode({ register_webhook = "${aws_apigatewayv2_api.bot.api_endpoint}/telegram" })

  triggers = {
    token  = data.aws_ssm_parameter.bot_token.version
    secret = aws_ssm_parameter.bot_secret.version
  }

  # Ready to answer as soon as Telegram sends the first command
  depends_on = [aws_apigatewayv2_route.bot, aws_apigatewayv2_stage.bot, aws_lambda_permission.bot_api, aws_iam_role_policy.bot]
}

# The TypeScript as it is: Node strips the types itself (NODE_OPTIONS below), and
# the AWS SDK comes with the runtime, so there is nothing to build. package.json
# tells Node that the files are ES modules.
data "archive_file" "bot" {
  type        = "zip"
  output_path = "${path.module}/../lambda/bot/build/bot.zip"

  dynamic "source" {
    for_each = setunion(fileset("${path.module}/../lambda/bot", "package.json"), fileset("${path.module}/../lambda/bot", "src/*"))
    content {
      content  = file("${path.module}/../lambda/bot/${source.value}")
      filename = source.value
    }
  }
}

resource "aws_lambda_function" "bot" {
  function_name    = local.bot_name
  description      = "Telegram bot that starts, stops and watches the Minecraft server"
  role             = aws_iam_role.bot.arn
  runtime          = "nodejs22.x"
  handler          = "src/index.handler"
  filename         = data.archive_file.bot.output_path
  source_code_hash = data.archive_file.bot.output_base64sha256
  timeout          = 25 # the HTTP API gives up after 30 seconds
  memory_size      = 256

  environment {
    variables = {
      # Runs the .ts files without a build. Node 22 strips types without the flag
      # from 22.18 on, so it only matters on an older runtime.
      NODE_OPTIONS              = "--experimental-strip-types --disable-warning=ExperimentalWarning"
      ECS_CLUSTER               = aws_ecs_cluster.main.name
      ECS_SERVICE               = aws_ecs_service.minecraft.name
      ASG_NAME                  = aws_autoscaling_group.minecraft.name
      TELEGRAM_PLAYERS_GROUP_ID = var.telegram_players_group_id
      TELEGRAM_CONTROL_GROUP_ID = var.telegram_control_group_id
      TOKEN_PARAM               = local.bot_token_parameter
      SECRET_PARAM              = local.bot_secret_parameter
      STATE_PARAM               = aws_ssm_parameter.bot_state.name
      SERVER_ADDRESS            = local.server_hostname
      VOLUME_ID                 = aws_ebs_volume.world.id
      BACKUP_NAME               = local.backup_name
      MAX_RUNTIME_HOURS         = tostring(var.max_runtime_hours)
      ALARM_TOPIC_ARN           = aws_sns_topic.alarms.arn
    }
  }

  depends_on = [aws_cloudwatch_log_group.bot]
}

resource "aws_cloudwatch_log_group" "bot" {
  name              = "/aws/lambda/${local.bot_name}"
  retention_in_days = 14
}

# What the bot remembers between calls, e.g. which alarms it has sent.
resource "aws_ssm_parameter" "bot_state" {
  name  = "/${var.project_name}/bot-state"
  type  = "String"
  value = "{}"

  # Written by the Lambda.
  lifecycle {
    ignore_changes = [value]
  }
}

# --- Public address for Telegram --------------------------------------------
resource "aws_apigatewayv2_api" "bot" {
  name          = local.bot_name
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "bot" {
  api_id                 = aws_apigatewayv2_api.bot.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.bot.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "bot" {
  api_id    = aws_apigatewayv2_api.bot.id
  route_key = "POST /telegram"
  target    = "integrations/${aws_apigatewayv2_integration.bot.id}"
}

resource "aws_apigatewayv2_stage" "bot" {
  api_id      = aws_apigatewayv2_api.bot.id
  name        = "$default"
  auto_deploy = true

  # Far more than a group needs, and a limit if somebody floods the address.
  default_route_settings {
    throttling_rate_limit  = 2
    throttling_burst_limit = 5
  }
}

resource "aws_lambda_permission" "bot_api" {
  statement_id  = "AllowHttpApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.bot.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.bot.execution_arn}/*/*/telegram"
}

# --- Regular check for failures ---------------------------------------------
resource "aws_scheduler_schedule" "bot_check" {
  name                = "${local.bot_name}-check"
  description         = "Looks for failed starts, stops and backups"
  schedule_expression = "rate(5 minutes)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.bot.arn
    role_arn = aws_iam_role.bot_check.arn
    input    = jsonencode({ check = true })
  }
}
