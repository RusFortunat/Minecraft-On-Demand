output "vpc_id" {
  value = module.network.vpc_id
}

output "public_subnet_id" {
  value = module.network.subnet_id
}

output "minecraft_security_group_id" {
  value = module.network.server_security_group_id
}

output "world_volume_id" {
  value = module.server.world_volume_id
}

output "ecs_cluster_name" {
  value = module.server.cluster_name
}

output "ecs_service_name" {
  value = module.server.service_name
}

output "autoscaling_group_name" {
  value = module.server.autoscaling_group_name
}

output "watchdog_repository_url" {
  value = module.server.watchdog_repository_url
}

# Where Telegram sends the commands; terraform apply registers it
# (modules/server-control/telegram.tf)
output "bot_url" {
  value = module.server_control.telegram_url
}

# The address to add as a connector in an AI client (docs/mcp.md)
output "mcp_url" {
  value = module.server_control.mcp_url
}

# For the GitHub OAuth App's "Authorization callback URL" (docs/authorization.md)
output "oauth_callback_url" {
  value = module.auth.callback_url
}

# For the repository variable AWS_WATCHDOG_ROLE_ARN (.github/workflows/watchdog.yml)
output "github_watchdog_role_arn" {
  value = module.server.github_watchdog_role_arn
}

output "aws_region" {
  value = var.aws_region
}

output "server_address" {
  value = module.server.server_hostname
}
