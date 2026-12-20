# The Minecraft server: an ECS service on an EC2 instance that exists only while
# the server runs, and the world on its own volume, which stays.
#
#   world.tf  - EBS volume for the world data
#   ec2.tf    - Launch template, Auto Scaling group (0-1 instances), ECS capacity provider
#               (boot script that mounts the world volume: user_data.sh.tftpl)
#   ecs.tf    - ECS cluster, task definition (minecraft + watchdog), service (desired_count = 0)
#   ecr.tf    - Image repository for the watchdog, and the role GitHub Actions pushes with
#   roles.tf  - Roles of the instance, of ECS and of the containers

locals {
  # Name of the world volume, and the Backup tag on its snapshots (backup module).
  world_name = "${var.project_name}-world"

  ecs_service_name = "minecraft"

  # Where the instance mounts the world volume (user_data.sh.tftpl).
  world_mount_point = "/mnt/world"

  server_hostname = "${var.server_subdomain}.${var.domain_name}"
}

data "aws_caller_identity" "current" {}

# DNS for the server. The hosted zone is created with the domain, outside
# Terraform. The watchdog creates and updates the A record on every start.
data "aws_route53_zone" "main" {
  name = var.domain_name
}
