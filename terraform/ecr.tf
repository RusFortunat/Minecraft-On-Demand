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
