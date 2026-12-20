output "world_volume_id" {
  value = aws_ebs_volume.world.id
}

output "world_volume_arn" {
  value = aws_ebs_volume.world.arn
}

output "log_group_name" {
  value = aws_cloudwatch_log_group.minecraft.name
}

output "log_group_arn" {
  value = aws_cloudwatch_log_group.minecraft.arn
}

output "watchdog_repository_url" {
  value = aws_ecr_repository.watchdog.repository_url
}

output "github_watchdog_role_arn" {
  value = aws_iam_role.github_watchdog.arn
}
