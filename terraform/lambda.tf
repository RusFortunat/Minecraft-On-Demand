# Server control: the Lambda that starts, stops and watches the Minecraft server.
# It is the Telegram bot, which Telegram calls for every command through the public
# HTTP API (apigateway.tf); the MCP server for AI clients (mcp.tf); and the alarms,
# with a schedule that looks for failures. Code in lambda/server-control/.

locals {
  # By name, because the watchdog and the instance, which the Lambda depends on,
  # need it too.
  server_control_name = "${var.project_name}-server-control"

  # Stored by hand (README), so that it never ends up in Terraform's state
  bot_token_parameter  = "/${var.project_name}/telegram-bot-token"
  bot_secret_parameter = "/${var.project_name}/telegram-webhook-secret"

  # What the bot needs to know about the server (lambda/server-control/src/config.ts)
  lambda_environment = {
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
    # For the MCP server's logs and costs tools
    SERVER_LOG_GROUP  = aws_cloudwatch_log_group.minecraft.name
    BUDGET_NAME       = aws_budgets_budget.monthly.name
    BUDGET_ACCOUNT_ID = data.aws_caller_identity.current.account_id
  }
}


# Only its version, which says when the token was changed: without decryption
# the state gets nothing but the encrypted value.
data "aws_ssm_parameter" "bot_token" {
  name            = local.bot_token_parameter
  with_decryption = false
}

# The TypeScript as it is: Node strips the types itself (NODE_OPTIONS below), and
# the AWS SDK comes with the runtime, so there is nothing to build. package.json
# tells Node that the files are ES modules. The zip keeps the folders of lambda/,
# server-control/ next to shared/, so that the imports of ../../shared/ still work.
data "archive_file" "server_control" {
  type        = "zip"
  output_path = "${path.module}/../lambda/server-control/build/lambda.zip"

  dynamic "source" {
    for_each = setunion(
      fileset("${path.module}/../lambda", "server-control/package.json"),
      fileset("${path.module}/../lambda", "server-control/src/**"),
      fileset("${path.module}/../lambda", "shared/*.{ts,json}"),
    )
    content {
      content  = file("${path.module}/../lambda/${source.value}")
      filename = source.value
    }
  }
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

# Tells Telegram where to send the group's commands
resource "aws_lambda_invocation" "bot_webhook" {
  function_name = aws_lambda_function.server_control.function_name
  input         = jsonencode({ register_webhook = local.telegram_url })

  triggers = {
    token  = data.aws_ssm_parameter.bot_token.version
    secret = aws_ssm_parameter.bot_secret.version
  }

  # Ready to answer as soon as Telegram sends the first command
  depends_on = [aws_apigatewayv2_route.telegram, aws_apigatewayv2_stage.public, aws_lambda_permission.server_control_api, aws_iam_role_policy.server_control]
}

resource "aws_lambda_function" "server_control" {
  function_name    = local.server_control_name
  description      = "Starts, stops and watches the Minecraft server: Telegram bot, MCP server, alarms"
  role             = aws_iam_role.server_control.arn
  runtime          = "nodejs22.x"
  handler          = "server-control/src/index.handler"
  filename         = data.archive_file.server_control.output_path
  source_code_hash = data.archive_file.server_control.output_base64sha256
  timeout          = 25 # the HTTP API gives up after 30 seconds
  memory_size      = 256

  environment {
    variables = merge(local.lambda_environment, local.mcp_environment)
  }

  depends_on = [aws_cloudwatch_log_group.server_control]
}

resource "aws_cloudwatch_log_group" "server_control" {
  name              = "/aws/lambda/${local.server_control_name}"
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

# --- Regular check for failures ---------------------------------------------
resource "aws_scheduler_schedule" "server_control_check" {
  name                = "${local.server_control_name}-check"
  description         = "Looks for failed starts, stops and backups"
  schedule_expression = "rate(5 minutes)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.server_control.arn
    role_arn = aws_iam_role.server_control_check.arn
    input    = jsonencode({ check = true })
  }
}
