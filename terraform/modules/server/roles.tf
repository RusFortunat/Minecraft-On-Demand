# Roles of the instance, of ECS and of the containers.

# --- Stopping the server ----------------------------------------------------
# Shared by the watchdog and the instance's boot script. Both also tell the
# group why, through the bot.
data "aws_iam_policy_document" "stop_server" {
  statement {
    sid       = "PostThroughBot"
    actions   = ["lambda:InvokeFunction"]
    resources = [var.server_control_arn]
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
    resources = ["arn:aws:ec2:${var.region}:${data.aws_caller_identity.current.account_id}:instance/*"]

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
