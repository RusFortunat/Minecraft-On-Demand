# Image repository for the watchdog sidecar, filled by docker/watchdog/push.sh.

resource "aws_ecr_repository" "watchdog" {
  name         = "${var.project_name}-watchdog"
  force_delete = true # the image can be rebuilt at any time
}

# Pushing a new "latest" leaves the old image untagged; delete those.
resource "aws_ecr_lifecycle_policy" "watchdog" {
  repository = aws_ecr_repository.watchdog.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Delete untagged images after a day"
      selection = {
        tagStatus   = "untagged"
        countType   = "sinceImagePushed"
        countUnit   = "days"
        countNumber = 1
      }
      action = { type = "expire" }
    }]
  })
}
