# --- Backup instance role ---------------------------------------------------
# It reads the world only through a snapshot, which it deletes again, and can
# change or delete only this project's snapshots, its own temporary volume and
# the archives in the backup bucket, never the world volume.
locals {
  ec2_arn       = "arn:aws:ec2:${var.region}:${data.aws_caller_identity.current.account_id}"
  snapshot_arns = "arn:aws:ec2:${var.region}::snapshot/*"
}

data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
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
    resources = [var.world_volume_arn]
  }

  statement {
    sid       = "CreateTaggedSnapshot"
    actions   = ["ec2:CreateSnapshot"]
    resources = [local.snapshot_arns]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/Backup"
      values   = [var.world_name]
    }
  }

  statement {
    sid       = "RestoreOwnSnapshots"
    actions   = ["ec2:CreateVolume"]
    resources = [local.snapshot_arns]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Backup"
      values   = [var.world_name]
    }
  }

  statement {
    sid       = "CreateTemporaryVolume"
    actions   = ["ec2:CreateVolume"]
    resources = ["${local.ec2_arn}:volume/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/Name"
      values   = ["${var.world_name}-check"]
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
    sid       = "DeleteOwnSnapshots"
    actions   = ["ec2:DeleteSnapshot"]
    resources = [local.snapshot_arns]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Backup"
      values   = [var.world_name]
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
      values   = ["${var.world_name}-check", "${var.project_name}-backup"]
    }
  }

  statement {
    sid       = "ListArchives"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.backups.arn]
  }

  # Upload, download for the check, move between checking/, world/ and failed/
  statement {
    sid       = "WriteAndCheckArchives"
    actions   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:AbortMultipartUpload"]
    resources = ["${aws_s3_bucket.backups.arn}/*"]
  }

  statement {
    sid       = "WriteResultToLog"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${var.log_group_arn}:*"]
  }

  statement {
    sid       = "PostThroughBot"
    actions   = ["lambda:InvokeFunction"]
    resources = [var.server_control_arn]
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
