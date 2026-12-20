# --- Authorization server role ---------------------------------------------
# Reads its signing key and the GitHub app's secret, remembers used tokens, and
# asks the server-control Lambda to post in the control room. Nothing of the
# Minecraft server.
data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "auth" {
  name               = local.name
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "auth" {
  statement {
    sid     = "ReadSecrets"
    actions = ["ssm:GetParameter"]
    resources = [
      for name in [local.github_secret_parameter, local.key_parameter] :
      "arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter${name}"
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
    resources = [var.notify_function_arn]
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
