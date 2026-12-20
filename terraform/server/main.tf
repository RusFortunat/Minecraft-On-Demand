# The server stack: what `terraform apply` and `terraform destroy` act on. The
# ECS cluster, service and task, the instance's launch template and Auto Scaling
# group, and their roles. Destroying it keeps the world, the backups, the bot and
# the MCP server, which are in the persistent stack (../persistent); apply that
# first. What this stack needs of it is looked up by name (lookups.tf).

module "names" {
  source = "../modules/names"

  project_name     = var.project_name
  region           = var.aws_region
  domain_name      = var.domain_name
  server_subdomain = var.server_subdomain
}

module "server" {
  source = "../modules/server"

  project_name          = var.project_name
  region                = var.aws_region
  domain_name           = var.domain_name
  minecraft_image       = var.minecraft_image
  minecraft_whitelist   = var.minecraft_whitelist
  instance_type         = var.instance_type
  task_memory           = var.task_memory
  java_heap_memory      = var.java_heap_memory
  shutdown_idle_minutes = var.shutdown_idle_minutes
  max_runtime_hours     = var.max_runtime_hours

  cluster_name           = module.names.cluster_name
  service_name           = module.names.service_name
  autoscaling_group_name = module.names.autoscaling_group_name
  server_hostname        = module.names.server_hostname

  subnet_id               = data.aws_subnet.public.id
  security_group_id       = data.aws_security_group.minecraft.id
  world_volume_id         = data.aws_ebs_volume.world.id
  world_volume_arn        = data.aws_ebs_volume.world.arn
  log_group_name          = data.aws_cloudwatch_log_group.minecraft.name
  watchdog_repository_url = data.aws_ecr_repository.watchdog.repository_url
  server_control_name     = data.aws_lambda_function.server_control.function_name
  server_control_arn      = data.aws_lambda_function.server_control.arn
}
