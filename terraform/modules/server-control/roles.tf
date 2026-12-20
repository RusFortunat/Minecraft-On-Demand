# --- Server control role ----------------------------------------------------
# Can start and stop this one server, see its state, and read the bot token. For
# the MCP server in the same Lambda also the server's logs and the budget.
data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "server_control" {
  name               = var.name
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "server_control" {
  statement {
    sid       = "StartAndStopService"
    actions   = ["ecs:DescribeServices", "ecs:UpdateService"]
    resources = [var.service_arn]
  }

  statement {
    sid       = "StartAndRemoveInstance"
    actions   = ["autoscaling:SetDesiredCapacity"]
    resources = [var.autoscaling_group_arn]
  }

  statement {
    sid       = "Describe"
    actions   = ["ec2:DescribeInstances", "ec2:DescribeVolumes"]
    resources = ["*"] # these actions don't support anything narrower
  }

  # Which backups there are: the names and sizes of the archives, never their content
  statement {
    sid       = "ListBackups"
    actions   = ["s3:ListBucket"]
    resources = [var.backup_bucket_arn]
  }

  statement {
    sid     = "ReadSecretsAndState"
    actions = ["ssm:GetParameter"]
    resources = [
      for name in [local.bot_token_parameter, local.bot_secret_parameter, aws_ssm_parameter.bot_state.name] :
      "arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter${name}"
    ]
  }

  statement {
    sid       = "SaveState"
    actions   = ["ssm:PutParameter"]
    resources = [aws_ssm_parameter.bot_state.arn]
  }

  statement {
    sid       = "WriteLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.server_control.arn}:*"]
  }

  statement {
    sid       = "EmailEscalatedAlarms"
    actions   = ["sns:Publish"]
    resources = [var.alarm_topic_arn]
  }

  # The MCP server's logs tool
  statement {
    sid       = "ReadServerLogs"
    actions   = ["logs:FilterLogEvents"]
    resources = ["${var.server_log_group_arn}:*"]
  }

  # The MCP server's costs tool
  statement {
    sid       = "ReadBudget"
    actions   = ["budgets:ViewBudget"]
    resources = ["arn:aws:budgets::${data.aws_caller_identity.current.account_id}:budget/${var.budget_name}"]
  }
}

resource "aws_iam_role_policy" "server_control" {
  name   = "minecraft-server-control"
  role   = aws_iam_role.server_control.id
  policy = data.aws_iam_policy_document.server_control.json
}

# --- Regular check ----------------------------------------------------------
# Lets EventBridge Scheduler run the regular check.
data "aws_iam_policy_document" "scheduler_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "server_control_check" {
  name               = "${var.name}-check"
  assume_role_policy = data.aws_iam_policy_document.scheduler_assume.json
}

data "aws_iam_policy_document" "server_control_check" {
  statement {
    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.server_control.arn]
  }
}

resource "aws_iam_role_policy" "server_control_check" {
  name   = "run-server-control-check"
  role   = aws_iam_role.server_control_check.id
  policy = data.aws_iam_policy_document.server_control_check.json
}
