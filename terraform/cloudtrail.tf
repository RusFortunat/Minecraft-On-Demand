# Sign-ins to the AWS console as the root user or that failed, and anything done
# as the root user, raise an alarm (lambda/server-control/src/alarms/security.ts).
#
# EventBridge only sees these with a trail. Root sign-ins and most other sign-ins
# are recorded in us-east-1, so a rule there passes them on to this region:
#
#   CloudTrail ──> EventBridge us-east-1 ──┐
#   CloudTrail ──> EventBridge home region ┴──> bot ──> control room (root also by email)
#
# Sign-ins through another region's console endpoint are recorded in that region
# and not seen. Cost: management events of the first trail are free; S3 for the
# logs is a few cents a month.

locals {
  trail_name = "${var.project_name}-trail"
  # By name, as the bucket policy has to exist before the trail
  trail_arn = "arn:aws:cloudtrail:${var.aws_region}:${data.aws_caller_identity.current.account_id}:trail/${local.trail_name}"

  # Root sign-ins and root activity, and failed sign-ins of anybody
  aws_activity_pattern = jsonencode({
    "detail-type" = ["AWS Console Sign In via CloudTrail", "AWS API Call via CloudTrail"]
    detail = {
      "$or" = [
        { userIdentity = { type = ["Root"] } },
        { responseElements = { ConsoleLogin = ["Failure"] } },
      ]
    }
  })

  # Passing on to the same region would send each event round and round.
  forward_from_us_east_1 = var.aws_region != "us-east-1"
}

# --- Trail ------------------------------------------------------------------
# Management events in every region, kept for 90 days. No log file validation:
# the trail is for the alarms, not for evidence.
resource "aws_cloudtrail" "main" {
  name                          = local.trail_name
  s3_bucket_name                = aws_s3_bucket.trail.id
  is_multi_region_trail         = true
  include_global_service_events = true

  depends_on = [aws_s3_bucket_policy.trail]
}

resource "aws_s3_bucket" "trail" {
  bucket        = "${local.trail_name}-${data.aws_caller_identity.current.account_id}"
  force_destroy = true # only logs, so that `terraform destroy` can remove it
}

resource "aws_s3_bucket_public_access_block" "trail" {
  bucket                  = aws_s3_bucket.trail.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "trail" {
  bucket = aws_s3_bucket.trail.id

  rule {
    id     = "expire"
    status = "Enabled"
    filter {}

    expiration {
      days = 90
    }
  }
}

resource "aws_s3_bucket_policy" "trail" {
  bucket = aws_s3_bucket.trail.id
  policy = data.aws_iam_policy_document.trail_bucket.json
}

data "aws_iam_policy_document" "trail_bucket" {
  statement {
    sid       = "CheckAcl"
    actions   = ["s3:GetBucketAcl"]
    resources = [aws_s3_bucket.trail.arn]

    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = [local.trail_arn]
    }
  }

  statement {
    sid       = "WriteLogs"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.trail.arn}/AWSLogs/${data.aws_caller_identity.current.account_id}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "s3:x-amz-acl"
      values   = ["bucket-owner-full-control"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = [local.trail_arn]
    }
  }
}

# --- Home region: to the bot ------------------------------------------------
resource "aws_cloudwatch_event_rule" "aws_activity" {
  name          = "${var.project_name}-aws-activity"
  description   = "Root sign-ins and activity, failed console sign-ins"
  event_pattern = local.aws_activity_pattern
}

resource "aws_cloudwatch_event_target" "aws_activity" {
  rule = aws_cloudwatch_event_rule.aws_activity.name
  arn  = aws_lambda_function.server_control.arn
}

resource "aws_lambda_permission" "server_control_aws_activity" {
  statement_id  = "AllowAwsActivityRule"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.server_control.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.aws_activity.arn
}

# --- us-east-1: on to the home region ---------------------------------------
resource "aws_cloudwatch_event_rule" "aws_activity_us_east_1" {
  count    = local.forward_from_us_east_1 ? 1 : 0
  provider = aws.us_east_1

  name          = "${var.project_name}-aws-activity"
  description   = "Passes root sign-ins and activity, and failed console sign-ins on to ${var.aws_region}"
  event_pattern = local.aws_activity_pattern
}

resource "aws_cloudwatch_event_target" "aws_activity_us_east_1" {
  count    = local.forward_from_us_east_1 ? 1 : 0
  provider = aws.us_east_1

  rule     = aws_cloudwatch_event_rule.aws_activity_us_east_1[0].name
  arn      = "arn:aws:events:${var.aws_region}:${data.aws_caller_identity.current.account_id}:event-bus/default"
  role_arn = aws_iam_role.forward_aws_activity[0].arn
}

resource "aws_iam_role" "forward_aws_activity" {
  count              = local.forward_from_us_east_1 ? 1 : 0
  name               = "${var.project_name}-forward-aws-activity"
  assume_role_policy = data.aws_iam_policy_document.events_assume.json
}

data "aws_iam_policy_document" "events_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "forward_aws_activity" {
  count = local.forward_from_us_east_1 ? 1 : 0
  name  = "put-events"
  role  = aws_iam_role.forward_aws_activity[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "events:PutEvents"
      Resource = "arn:aws:events:${var.aws_region}:${data.aws_caller_identity.current.account_id}:event-bus/default"
    }]
  })
}
