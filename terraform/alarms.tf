# Alarms that come from AWS itself, and the alarm topic that emails the
# escalated ones. The bot posts every alarm in the control room (lambda/server-control/src/alarms/alarms.ts).
#
#   AWS Budgets ──> alarm topic ──> email
#                       │
#                       └──> bot ──> control room
#   bot (escalated alarm) ──> alarm topic ──> email only: the bot's subscription skips its own
#
#   ECS: a container ran out of memory ──> bot ──> control room
#
# Sign-ins and root activity come from CloudTrail (cloudtrail.tf).

# --- Alarm topic ------------------------------------------------------------
# Not encrypted: AWS Budgets cannot publish to a topic with the AWS managed key,
# and the alarms hold nothing secret.
resource "aws_sns_topic" "alarms" {
  name = "${var.project_name}-alarms"
}

# AWS sends a confirmation email after the first apply: until its link is clicked,
# nothing is emailed.
resource "aws_sns_topic_subscription" "alarm_email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.budget_email
}

# Everything but what the bot published itself (marked "source": "bot", lambda/server-control/src/server/aws/bot.ts)
resource "aws_sns_topic_subscription" "alarm_server_control" {
  topic_arn     = aws_sns_topic.alarms.arn
  protocol      = "lambda"
  endpoint      = aws_lambda_function.server_control.arn
  filter_policy = jsonencode({ source = [{ exists = false }] })
}

resource "aws_lambda_permission" "server_control_alarms" {
  statement_id  = "AllowAlarmTopic"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.server_control.function_name
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.alarms.arn
}

resource "aws_sns_topic_policy" "alarms" {
  arn    = aws_sns_topic.alarms.arn
  policy = data.aws_iam_policy_document.alarm_topic.json
}

data "aws_iam_policy_document" "alarm_topic" {
  statement {
    sid       = "OwnAccount"
    actions   = ["sns:Publish", "sns:Subscribe", "sns:GetTopicAttributes", "sns:SetTopicAttributes"]
    resources = [aws_sns_topic.alarms.arn]

    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
  }

  statement {
    sid       = "Budgets"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alarms.arn]

    principals {
      type        = "Service"
      identifiers = ["budgets.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

# --- Container out of memory ------------------------------------------------
# Only stopped tasks of this cluster with a container the kernel killed for lack
# of memory. Exit code 137 alone is not enough: a stop that takes too long ends
# with it too.
resource "aws_cloudwatch_event_rule" "out_of_memory" {
  name        = "${var.project_name}-out-of-memory"
  description = "A Minecraft container ran out of memory"

  event_pattern = jsonencode({
    source        = ["aws.ecs"]
    "detail-type" = ["ECS Task State Change"]
    detail = {
      clusterArn = [aws_ecs_cluster.main.arn]
      lastStatus = ["STOPPED"]
      containers = { reason = [{ prefix = "OutOfMemoryError" }] }
    }
  })
}

resource "aws_cloudwatch_event_target" "out_of_memory" {
  rule = aws_cloudwatch_event_rule.out_of_memory.name
  arn  = aws_lambda_function.server_control.arn
}

resource "aws_lambda_permission" "server_control_out_of_memory" {
  statement_id  = "AllowOutOfMemoryRule"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.server_control.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.out_of_memory.arn
}
