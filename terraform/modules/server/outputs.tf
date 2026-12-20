output "cluster_name" {
  value = aws_ecs_cluster.main.name
}

output "cluster_arn" {
  value = aws_ecs_cluster.main.arn
}

output "service_name" {
  value = aws_ecs_service.minecraft.name
}

output "service_arn" {
  value = aws_ecs_service.minecraft.id
}

output "autoscaling_group_name" {
  value = aws_autoscaling_group.minecraft.name
}

output "autoscaling_group_arn" {
  value = aws_autoscaling_group.minecraft.arn
}

output "world_volume_id" {
  value = aws_ebs_volume.world.id
}

output "world_volume_arn" {
  value = aws_ebs_volume.world.arn
}

# Name of the world volume, and the Backup tag on its snapshots
output "world_name" {
  value = local.world_name
}

output "server_hostname" {
  value = local.server_hostname
}

# Where the Minecraft server and the watchdog log; the backup job too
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
