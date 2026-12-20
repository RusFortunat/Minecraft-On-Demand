output "vpc_id" {
  value = aws_vpc.main.id
}

output "public_subnet_id" {
  value = aws_subnet.public.id
}

output "minecraft_security_group_id" {
  value = aws_security_group.minecraft.id
}

output "world_volume_id" {
  value = aws_ebs_volume.world.id
}

output "ecs_cluster_name" {
  value = aws_ecs_cluster.main.name
}

output "ecs_service_name" {
  value = aws_ecs_service.minecraft.name
}

output "autoscaling_group_name" {
  value = aws_autoscaling_group.minecraft.name
}

output "watchdog_repository_url" {
  value = aws_ecr_repository.watchdog.repository_url
}

# Where Telegram sends the commands; terraform apply registers it (lambda.tf)
output "bot_url" {
  value = local.telegram_url
}

# The address to add as a connector in an AI client (docs/mcp.md)
output "mcp_url" {
  value = local.mcp_url
}

# For the GitHub OAuth App's "Authorization callback URL" (docs/authorization.md)
output "oauth_callback_url" {
  value = local.oauth_callback_url
}

# For the repository variable AWS_WATCHDOG_ROLE_ARN (.github/workflows/watchdog.yml)
output "github_watchdog_role_arn" {
  value = aws_iam_role.github_watchdog.arn
}

output "aws_region" {
  value = var.aws_region
}

output "server_address" {
  value = local.server_hostname
}
