# All IAM roles and policy documents for the project live here.

# --- ECS: shared trust policy -----------------------------------------------
data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

# --- Stopping the server ----------------------------------------------------
# Shared by the watchdog and the instance's boot script. Both also tell the
# group why, through the bot.
data "aws_iam_policy_document" "stop_server" {
  statement {
    sid       = "PostThroughBot"
    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.server_control.arn]
  }

  statement {
    sid       = "StopService"
    actions   = ["ecs:UpdateService"]
    resources = [aws_ecs_service.minecraft.id]
  }

  statement {
    sid       = "RemoveInstance"
    actions   = ["autoscaling:SetDesiredCapacity"]
    resources = [aws_autoscaling_group.minecraft.arn]
  }
}

# --- EC2 instance role ------------------------------------------------------
# Used by the ECS agent on the host to join the cluster and run tasks, and by
# the boot script to attach the world volume.
data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "ecs_instance" {
  name               = "${var.project_name}-ecs-instance"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume.json
}

resource "aws_iam_role_policy_attachment" "ecs_instance" {
  role       = aws_iam_role.ecs_instance.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonEC2ContainerServiceforEC2Role"
}

data "aws_caller_identity" "current" {}

# Only the world volume, and only to this project's instances.
data "aws_iam_policy_document" "ecs_instance" {
  source_policy_documents = [data.aws_iam_policy_document.stop_server.json]

  statement {
    sid       = "AttachWorldVolume"
    actions   = ["ec2:AttachVolume"]
    resources = [aws_ebs_volume.world.arn]
  }

  statement {
    sid       = "AttachToOwnInstances"
    actions   = ["ec2:AttachVolume"]
    resources = ["arn:aws:ec2:${var.aws_region}:${data.aws_caller_identity.current.account_id}:instance/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Project"
      values   = [var.project_name]
    }
  }
}

resource "aws_iam_role_policy" "ecs_instance" {
  name   = "minecraft-instance"
  role   = aws_iam_role.ecs_instance.id
  policy = data.aws_iam_policy_document.ecs_instance.json
}

resource "aws_iam_instance_profile" "ecs_instance" {
  name = "${var.project_name}-ecs-instance"
  role = aws_iam_role.ecs_instance.name
}

# --- ECS execution role -----------------------------------------------------
# Used by ECS itself (not the containers) to pull images and write logs.
resource "aws_iam_role" "ecs_execution" {
  name               = "${var.project_name}-ecs-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy_attachment" "ecs_execution" {
  role       = aws_iam_role.ecs_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

# --- ECS task role ----------------------------------------------------------
# Credentials the containers run with. Every container in the task shares it,
# so keep it minimal: what the watchdog needs to update this one DNS record and
# to stop this one server.
resource "aws_iam_role" "ecs_task" {
  name               = "${var.project_name}-ecs-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

data "aws_iam_policy_document" "ecs_task" {
  source_policy_documents = [data.aws_iam_policy_document.stop_server.json]

  statement {
    sid       = "UpdateServerDnsRecord"
    actions   = ["route53:ChangeResourceRecordSets"]
    resources = [data.aws_route53_zone.main.arn]

    condition {
      test     = "ForAllValues:StringEquals"
      variable = "route53:ChangeResourceRecordSetsNormalizedRecordNames"
      values   = [local.server_hostname]
    }

    condition {
      test     = "ForAllValues:StringEquals"
      variable = "route53:ChangeResourceRecordSetsRecordTypes"
      values   = ["A"]
    }

    condition {
      test     = "ForAllValues:StringEquals"
      variable = "route53:ChangeResourceRecordSetsActions"
      values   = ["UPSERT"]
    }
  }
}

resource "aws_iam_role_policy" "ecs_task" {
  name   = "minecraft-task"
  role   = aws_iam_role.ecs_task.id
  policy = data.aws_iam_policy_document.ecs_task.json
}

# --- Backup instance role ---------------------------------------------------
# Used by the weekly backup instance (backup.tf). It reads the world only through
# snapshots, and can change or delete only this project's snapshots and its own
# temporary volume, never the world volume.
locals {
  ec2_arn       = "arn:aws:ec2:${var.aws_region}:${data.aws_caller_identity.current.account_id}"
  snapshot_arns = "arn:aws:ec2:${var.aws_region}::snapshot/*"
}

resource "aws_iam_role" "backup" {
  name               = "${var.project_name}-backup"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume.json
}

data "aws_iam_policy_document" "backup" {
  statement {
    sid       = "Describe"
    actions   = ["ec2:DescribeSnapshots", "ec2:DescribeVolumes"]
    resources = ["*"] # these actions don't support anything narrower
  }

  statement {
    sid       = "SnapshotWorldVolume"
    actions   = ["ec2:CreateSnapshot"]
    resources = [aws_ebs_volume.world.arn]
  }

  statement {
    sid       = "CreateTaggedSnapshot"
    actions   = ["ec2:CreateSnapshot"]
    resources = [local.snapshot_arns]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/Backup"
      values   = [local.backup_name]
    }
  }

  statement {
    sid       = "RestoreOwnSnapshots"
    actions   = ["ec2:CreateVolume"]
    resources = [local.snapshot_arns]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Backup"
      values   = [local.backup_name]
    }
  }

  statement {
    sid       = "CreateTemporaryVolume"
    actions   = ["ec2:CreateVolume"]
    resources = ["${local.ec2_arn}:volume/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/Name"
      values   = ["${local.backup_name}-check"]
    }
  }

  statement {
    sid       = "TagOnCreation"
    actions   = ["ec2:CreateTags"]
    resources = [local.snapshot_arns, "${local.ec2_arn}:volume/*"]

    condition {
      test     = "StringEquals"
      variable = "ec2:CreateAction"
      values   = ["CreateSnapshot", "CreateVolume"]
    }
  }

  statement {
    sid       = "MarkAndDeleteOwnSnapshots"
    actions   = ["ec2:CreateTags", "ec2:DeleteSnapshot"]
    resources = [local.snapshot_arns]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Backup"
      values   = [local.backup_name]
    }
  }

  # The temporary volume and the backup instance itself, by their Name tags.
  statement {
    sid       = "UseTemporaryVolume"
    actions   = ["ec2:AttachVolume", "ec2:DeleteVolume", "ec2:ModifyInstanceAttribute"]
    resources = ["${local.ec2_arn}:volume/*", "${local.ec2_arn}:instance/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Name"
      values   = ["${local.backup_name}-check", "${var.project_name}-backup"]
    }
  }

  statement {
    sid       = "WriteResultToLog"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.minecraft.arn}:*"]
  }

  statement {
    sid       = "PostThroughBot"
    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.server_control.arn]
  }
}

resource "aws_iam_role_policy" "backup" {
  name   = "minecraft-backup"
  role   = aws_iam_role.backup.id
  policy = data.aws_iam_policy_document.backup.json
}

resource "aws_iam_instance_profile" "backup" {
  name = "${var.project_name}-backup"
  role = aws_iam_role.backup.name
}

# --- Backup schedule role ---------------------------------------------------
# Lets EventBridge Scheduler start the backup instance from its launch template,
# and nothing else.
data "aws_iam_policy_document" "scheduler_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "backup_schedule" {
  name               = "${var.project_name}-backup-schedule"
  assume_role_policy = data.aws_iam_policy_document.scheduler_assume.json
}

data "aws_iam_policy_document" "backup_schedule" {
  statement {
    sid       = "LaunchFromTemplate"
    actions   = ["ec2:RunInstances"]
    resources = ["*"]

    condition {
      test     = "ArnLike"
      variable = "ec2:LaunchTemplate"
      values   = [aws_launch_template.backup.arn]
    }
  }

  statement {
    sid       = "TagOnLaunch"
    actions   = ["ec2:CreateTags"]
    resources = ["${local.ec2_arn}:instance/*", "${local.ec2_arn}:volume/*"]

    condition {
      test     = "StringEquals"
      variable = "ec2:CreateAction"
      values   = ["RunInstances"]
    }
  }

  statement {
    sid       = "PassInstanceRole"
    actions   = ["iam:PassRole"]
    resources = [aws_iam_role.backup.arn]
  }
}

resource "aws_iam_role_policy" "backup_schedule" {
  name   = "start-backup-instance"
  role   = aws_iam_role.backup_schedule.id
  policy = data.aws_iam_policy_document.backup_schedule.json
}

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
  name               = local.server_control_name
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "server_control" {
  statement {
    sid       = "StartAndStopService"
    actions   = ["ecs:DescribeServices", "ecs:UpdateService"]
    resources = [aws_ecs_service.minecraft.id]
  }

  statement {
    sid       = "StartAndRemoveInstance"
    actions   = ["autoscaling:SetDesiredCapacity"]
    resources = [aws_autoscaling_group.minecraft.arn]
  }

  statement {
    sid       = "Describe"
    actions   = ["ec2:DescribeInstances", "ec2:DescribeSnapshots", "ec2:DescribeVolumes"]
    resources = ["*"] # these actions don't support anything narrower
  }

  statement {
    sid     = "ReadSecretsAndState"
    actions = ["ssm:GetParameter"]
    resources = [
      for name in [local.bot_token_parameter, local.bot_secret_parameter, aws_ssm_parameter.bot_state.name] :
      "arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${name}"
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
    resources = [aws_sns_topic.alarms.arn]
  }

  # The MCP server's logs tool
  statement {
    sid       = "ReadServerLogs"
    actions   = ["logs:FilterLogEvents"]
    resources = ["${aws_cloudwatch_log_group.minecraft.arn}:*"]
  }

  # The MCP server's costs tool
  statement {
    sid       = "ReadBudget"
    actions   = ["budgets:ViewBudget"]
    resources = ["arn:aws:budgets::${data.aws_caller_identity.current.account_id}:budget/${aws_budgets_budget.monthly.name}"]
  }
}

resource "aws_iam_role_policy" "server_control" {
  name   = "minecraft-server-control"
  role   = aws_iam_role.server_control.id
  policy = data.aws_iam_policy_document.server_control.json
}

# Lets EventBridge Scheduler run the regular check.
resource "aws_iam_role" "server_control_check" {
  name               = "${local.server_control_name}-check"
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

# --- Authorization server role ---------------------------------------------
# Reads its signing key and the GitHub app's secret, remembers used tokens, and
# asks the server-control Lambda to post in the control room. Nothing of the
# Minecraft server.
resource "aws_iam_role" "auth" {
  name               = local.auth_name
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "auth" {
  statement {
    sid     = "ReadSecrets"
    actions = ["ssm:GetParameter"]
    resources = [
      for name in [local.github_secret_parameter, local.auth_key_parameter] :
      "arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${name}"
    ]
  }

  statement {
    sid       = "UseTokensOnce"
    actions   = ["dynamodb:PutItem"]
    resources = [aws_dynamodb_table.auth_tokens.arn]
  }

  statement {
    sid       = "NotifyThroughBot"
    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.server_control.arn]
  }

  statement {
    sid       = "WriteLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.auth.arn}:*"]
  }
}

resource "aws_iam_role_policy" "auth" {
  name   = "minecraft-auth"
  role   = aws_iam_role.auth.id
  policy = data.aws_iam_policy_document.auth.json
}

# --- GitHub Actions: pushing the watchdog image ------------------------------
# The workflow in .github/workflows/watchdog.yml logs in through GitHub's OIDC
# provider, so no AWS keys are stored in GitHub. An account has only one such
# provider and other projects may use it, so it is looked up, not created. If
# it is missing: IAM console > Identity providers > OpenID Connect,
# https://token.actions.githubusercontent.com, audience sts.amazonaws.com.
data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

data "aws_iam_policy_document" "github_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [data.aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    # Only runs on the main branch of this repository, not from forks, pull
    # requests or other branches.
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["${var.github_oidc_subject_prefix}:ref:refs/heads/main"]
    }
  }
}

resource "aws_iam_role" "github_watchdog" {
  name               = "${var.project_name}-github-watchdog"
  assume_role_policy = data.aws_iam_policy_document.github_assume.json
}

data "aws_iam_policy_document" "github_watchdog" {
  statement {
    sid       = "LogIn"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"] # this action doesn't support anything narrower
  }

  statement {
    sid = "PushWatchdogImage"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:BatchGetImage",
      "ecr:CompleteLayerUpload",
      "ecr:InitiateLayerUpload",
      "ecr:PutImage",
      "ecr:UploadLayerPart",
    ]
    resources = [aws_ecr_repository.watchdog.arn]
  }
}

resource "aws_iam_role_policy" "github_watchdog" {
  name   = "push-watchdog-image"
  role   = aws_iam_role.github_watchdog.id
  policy = data.aws_iam_policy_document.github_watchdog.json
}
