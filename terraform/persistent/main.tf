# The persistent stack: everything that must survive the server stack being
# destroyed and built again (../server). Never destroyed by automation.
#
#   names          - The names both stacks agree on
#   network        - VPC, public subnet, the server's security group
#   server_storage - World volume, the server's log group, watchdog image repository
#   backup         - Weekly checked snapshots of the world volume, by a temporary instance
#   server_control - The Lambda: Telegram bot, MCP server, regular check for failures
#   auth           - Authorization server: GitHub sign-in and tokens
#   alarms         - Alarm topic, budget, CloudTrail, EventBridge rules
#   api            - The public HTTP API; server_control and auth add their routes
#
# The server stack's parts are named here only through the names module: they
# may not exist.

module "names" {
  source = "../modules/names"

  project_name     = var.project_name
  region           = var.aws_region
  domain_name      = var.domain_name
  server_subdomain = var.server_subdomain
}

module "network" {
  source = "../modules/network"

  project_name        = var.project_name
  vpc_cidr            = var.vpc_cidr
  availability_zone   = var.availability_zone
  subnet_name         = module.names.subnet_name
  security_group_name = module.names.security_group_name
}

module "server_storage" {
  source = "../modules/server-storage"

  project_name               = var.project_name
  availability_zone          = var.availability_zone
  world_volume_size          = var.world_volume_size
  github_oidc_subject_prefix = var.github_oidc_subject_prefix
  world_name                 = module.names.world_name
  log_group_name             = module.names.log_group_name
  watchdog_repository_name   = module.names.watchdog_repository_name
}

module "backup" {
  source = "../modules/backup"

  project_name        = var.project_name
  region              = var.aws_region
  availability_zone   = var.availability_zone
  backup_schedule     = var.backup_schedule
  backup_count        = var.backup_count
  max_runtime_hours   = var.max_runtime_hours
  subnet_id           = module.network.subnet_id
  vpc_id              = module.network.vpc_id
  world_volume_size   = var.world_volume_size
  world_volume_id     = module.server_storage.world_volume_id
  world_volume_arn    = module.server_storage.world_volume_arn
  world_name          = module.names.world_name
  log_group_name      = module.server_storage.log_group_name
  log_group_arn       = module.server_storage.log_group_arn
  server_control_name = module.names.server_control_name
  server_control_arn  = module.server_control.function_arn
}

module "server_control" {
  source = "../modules/server-control"

  name                      = module.names.server_control_name
  project_name              = var.project_name
  region                    = var.aws_region
  max_runtime_hours         = var.max_runtime_hours
  telegram_players_group_id = var.telegram_players_group_id
  telegram_control_group_id = var.telegram_control_group_id
  mcp_users                 = var.mcp_users

  cluster_name           = module.names.cluster_name
  service_name           = module.names.service_name
  service_arn            = module.names.service_arn
  autoscaling_group_name = module.names.autoscaling_group_name
  autoscaling_group_arn  = module.names.autoscaling_group_arn_pattern
  server_hostname        = module.names.server_hostname

  world_volume_id       = module.server_storage.world_volume_id
  server_log_group_name = module.server_storage.log_group_name
  server_log_group_arn  = module.server_storage.log_group_arn

  alarm_topic_arn = module.alarms.topic_arn
  budget_name     = module.alarms.budget_name

  backup_bucket_name = module.backup.bucket_name
  backup_bucket_arn  = module.backup.bucket_arn

  api_id            = module.api.id
  api_execution_arn = module.api.execution_arn
  api_url           = module.api.url
  api_stage_id      = module.api.stage_id

  auth_issuer   = module.auth.issuer
  auth_jwks_url = module.auth.jwks_url
}

module "auth" {
  source = "../modules/auth"

  project_name           = var.project_name
  region                 = var.aws_region
  github_oauth_client_id = var.github_oauth_client_id

  # Who gets tokens for what. Add a resource here to sign people in for another app.
  resources = [module.server_control.mcp_resource]

  notify_function_name = module.names.server_control_name
  notify_function_arn  = module.server_control.function_arn

  api_id            = module.api.id
  api_execution_arn = module.api.execution_arn
  api_url           = module.api.url
}

module "alarms" {
  source = "../modules/alarms"

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  project_name        = var.project_name
  region              = var.aws_region
  email               = var.budget_email
  monthly_budget_usd  = var.monthly_budget_usd
  cluster_arn         = module.names.cluster_arn
  server_control_name = module.server_control.function_name
  server_control_arn  = module.server_control.function_arn
}

module "api" {
  source = "../modules/api"

  project_name  = var.project_name
  client_routes = concat(module.server_control.mcp_routes, module.auth.routes)
}
