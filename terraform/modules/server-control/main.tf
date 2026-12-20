# Server control: the Lambda that starts, stops and watches the Minecraft server.
# Code in lambda/server-control/. It is
#
#   telegram.tf - the Telegram bot, which Telegram calls for every command
#   mcp.tf      - the MCP server for AI clients
#   main.tf     - the Lambda itself, and the alarms' regular check for failures
#   roles.tf    - its role, and the role that runs the check
#
# Telegram and AI clients reach it through the public HTTP API (api module); the
# alarms module sends it what AWS reports.

locals {
  # Stored by hand (README), so that it never ends up in Terraform's state
  bot_token_parameter  = "/${var.project_name}/telegram-bot-token"
  bot_secret_parameter = "/${var.project_name}/telegram-webhook-secret"

  # What the bot needs to know about the server (lambda/server-control/src/config.ts)
  lambda_environment = {
    # Runs the .ts files without a build. Node 22 strips types without the flag
    # from 22.18 on, so it only matters on an older runtime.
    NODE_OPTIONS              = "--experimental-strip-types --disable-warning=ExperimentalWarning"
    ECS_CLUSTER               = var.cluster_name
    ECS_SERVICE               = var.service_name
    ASG_NAME                  = var.autoscaling_group_name
    TELEGRAM_PLAYERS_GROUP_ID = var.telegram_players_group_id
    TELEGRAM_CONTROL_GROUP_ID = var.telegram_control_group_id
    TOKEN_PARAM               = local.bot_token_parameter
    SECRET_PARAM              = local.bot_secret_parameter
    STATE_PARAM               = aws_ssm_parameter.bot_state.name
    SERVER_ADDRESS            = var.server_hostname
    VOLUME_ID                 = var.world_volume_id
    BACKUP_BUCKET             = var.backup_bucket_name
    MAX_RUNTIME_HOURS         = tostring(var.max_runtime_hours)
    ALARM_TOPIC_ARN           = var.alarm_topic_arn
    # For the MCP server's logs and costs tools
    SERVER_LOG_GROUP  = var.server_log_group_name
    BUDGET_NAME       = var.budget_name
    BUDGET_ACCOUNT_ID = data.aws_caller_identity.current.account_id
  }
}

data "aws_caller_identity" "current" {}

# The TypeScript as it is: Node strips the types itself (NODE_OPTIONS above), and
# the AWS SDK comes with the runtime, so there is nothing to build. package.json
# tells Node that the files are ES modules. The zip keeps the folders of lambda/,
# server-control/ next to shared/, so that the imports of ../../shared/ still work.
data "archive_file" "server_control" {
  type        = "zip"
  output_path = "${path.module}/../../../lambda/server-control/build/lambda.zip"

  dynamic "source" {
    for_each = setunion(
      fileset("${path.module}/../../../lambda", "server-control/package.json"),
      fileset("${path.module}/../../../lambda", "server-control/src/**"),
      fileset("${path.module}/../../../lambda", "shared/*.{ts,json}"),
    )
    content {
      content  = file("${path.module}/../../../lambda/${source.value}")
      filename = source.value
    }
  }
}

resource "aws_lambda_function" "server_control" {
  function_name    = var.name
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
  name              = "/aws/lambda/${var.name}"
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

# --- The public HTTP API ----------------------------------------------------
# Telegram's webhook and the MCP server's routes (telegram.tf, mcp.tf) all go
# to this one integration.
resource "aws_apigatewayv2_integration" "server_control" {
  api_id                 = var.api_id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.server_control.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_lambda_permission" "server_control_api" {
  statement_id  = "AllowHttpApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.server_control.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${var.api_execution_arn}/*/*"
}

# --- Regular check for failures ---------------------------------------------
resource "aws_scheduler_schedule" "server_control_check" {
  name                = "${var.name}-check"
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

# --- The server is off ------------------------------------------------------
# Tells the control room when the instance is really gone, after any kind of
# stop: /stop, the MCP server, the watchdog, or the check trying again. Found by
# the group's name, so the rule stays while the server stack is destroyed.
resource "aws_cloudwatch_event_rule" "instance_removed" {
  name        = "${var.name}-instance-removed"
  description = "The Minecraft server's instance was terminated"

  event_pattern = jsonencode({
    source        = ["aws.autoscaling"]
    "detail-type" = ["EC2 Instance Terminate Successful"]
    detail        = { AutoScalingGroupName = [var.autoscaling_group_name] }
  })
}

resource "aws_cloudwatch_event_target" "instance_removed" {
  rule = aws_cloudwatch_event_rule.instance_removed.name
  arn  = aws_lambda_function.server_control.arn
}

resource "aws_lambda_permission" "server_control_instance_removed" {
  statement_id  = "AllowInstanceRemovedRule"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.server_control.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.instance_removed.arn
}
