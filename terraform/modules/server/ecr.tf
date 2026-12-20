# Image repository for the watchdog sidecar. GitHub Actions builds and pushes the
# image (.github/workflows/watchdog.yml) as "latest" and as the commit it was
# built from; the task uses "latest", so a new image is used from the next start.

resource "aws_ecr_repository" "watchdog" {
  name         = "${var.project_name}-watchdog"
  force_delete = true # the image can be rebuilt at any time
}

# Keep a few older builds to go back to, delete the rest.
resource "aws_ecr_lifecycle_policy" "watchdog" {
  repository = aws_ecr_repository.watchdog.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the 5 newest images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 5
      }
      action = { type = "expire" }
    }]
  })
}

# --- GitHub Actions: pushing the watchdog image ------------------------------
# The workflow logs in through GitHub's OIDC provider, so no AWS keys are stored
# in GitHub. An account has only one such provider and other projects may use
# it, so it is looked up, not created. If it is missing: IAM console > Identity
# providers > OpenID Connect, https://token.actions.githubusercontent.com,
# audience sts.amazonaws.com.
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
