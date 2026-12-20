# The Minecraft server: an ECS service on an EC2 instance that exists only while
# the server runs. All of it can be destroyed and built again; the world volume,
# the logs and the watchdog image stay (server-storage module).
#
#   ec2.tf    - Launch template, Auto Scaling group (0-1 instances), ECS capacity provider
#               (boot script that mounts the world volume: user_data.sh.tftpl)
#   ecs.tf    - ECS cluster, task definition (minecraft + watchdog), service (desired_count = 0)
#   roles.tf  - Roles of the instance, of ECS and of the containers

locals {
  # Where the instance mounts the world volume (user_data.sh.tftpl).
  world_mount_point = "/mnt/world"
}

data "aws_caller_identity" "current" {}

# DNS for the server. The hosted zone is created with the domain, outside
# Terraform. The watchdog creates and updates the A record on every start.
data "aws_route53_zone" "main" {
  name = var.domain_name
}
