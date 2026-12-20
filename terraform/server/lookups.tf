# What this stack needs of the persistent stack, found by the names both agree on
# (modules/names). Found in AWS, not in the persistent stack's state, so this
# stack needs no access to that state. If the plan fails here, apply the
# persistent stack first.

data "aws_subnet" "public" {
  tags = {
    Name    = module.names.subnet_name
    Project = var.project_name
  }
}

data "aws_security_group" "minecraft" {
  name = module.names.security_group_name
}

# The backup job's temporary copies are named <world>-check, so they don't match.
data "aws_ebs_volume" "world" {
  most_recent = true

  filter {
    name   = "tag:Name"
    values = [module.names.world_name]
  }
}

data "aws_cloudwatch_log_group" "minecraft" {
  name = module.names.log_group_name
}

data "aws_ecr_repository" "watchdog" {
  name = module.names.watchdog_repository_name
}

data "aws_lambda_function" "server_control" {
  function_name = module.names.server_control_name
}
