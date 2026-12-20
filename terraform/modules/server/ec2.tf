# The EC2 host for the Minecraft task. There is no instance while the server is
# off: when the ECS service goes to 1, the capacity provider scales this group
# from 0 to 1. The watchdog sets it back to 0 when it stops the server; if the
# service is stopped by hand, the capacity provider does so after ~15 minutes.

# Latest ECS-optimized Amazon Linux 2023 image, with the ECS agent. A new release
# shows up in the plan as a new launch template version and is used the next
# time an instance starts.
data "aws_ssm_parameter" "ecs_ami" {
  name = "/aws/service/ecs/optimized-ami/amazon-linux-2023/recommended/image_id"
}

resource "aws_launch_template" "minecraft" {
  name                   = var.project_name
  image_id               = data.aws_ssm_parameter.ecs_ami.insecure_value
  instance_type          = var.instance_type
  vpc_security_group_ids = [var.security_group_id]
  update_default_version = true

  iam_instance_profile {
    arn = aws_iam_instance_profile.ecs_instance.arn
  }

  # Mounts the world volume, then joins the ECS cluster. The group, service and
  # bot are passed by name: they depend on this template, not the other way round.
  user_data = base64encode(templatefile("${path.module}/user_data.sh.tftpl", {
    region      = var.region
    cluster     = aws_ecs_cluster.main.name
    service     = var.service_name
    asg         = var.autoscaling_group_name
    bot         = var.server_control_name
    volume_id   = var.world_volume_id
    mount_point = local.world_mount_point
    # An hour after the watchdog's own limit, so it only acts if that failed.
    hard_limit_hours = var.max_runtime_hours + 1
  }))

  # Holds only the OS and container images; the world is on its own volume
  # (server-storage module).
  block_device_mappings {
    device_name = "/dev/xvda"

    ebs {
      volume_size           = 30 # the minimum for this AMI
      volume_type           = "gp3"
      encrypted             = true
      delete_on_termination = true
    }
  }

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required" # IMDSv2 only
  }

  # Provider default_tags don't reach what the Auto Scaling group launches.
  dynamic "tag_specifications" {
    for_each = ["instance", "volume"]

    content {
      resource_type = tag_specifications.value

      tags = {
        Name    = var.project_name
        Project = var.project_name
      }
    }
  }
}

resource "aws_autoscaling_group" "minecraft" {
  name                = var.autoscaling_group_name
  min_size            = 0
  max_size            = 1 # a hard cap: never pay for a second instance
  desired_capacity    = 0
  vpc_zone_identifier = [var.subnet_id] # the world volume's zone

  launch_template {
    id      = aws_launch_template.minecraft.id
    version = aws_launch_template.minecraft.latest_version
  }

  # ECS adds this tag itself; declared so Terraform doesn't remove it.
  tag {
    key                 = "AmazonECSManaged"
    value               = "true"
    propagate_at_launch = true
  }

  # desired_capacity is changed at runtime by the capacity provider and the
  # watchdog.
  lifecycle {
    ignore_changes = [desired_capacity]
  }
}

resource "aws_ecs_capacity_provider" "minecraft" {
  name = var.project_name

  auto_scaling_group_provider {
    auto_scaling_group_arn = aws_autoscaling_group.minecraft.arn

    # Let a running task stop cleanly (and save the world) before its
    # instance is terminated.
    managed_draining = "ENABLED"

    # Not needed: with one instance, scale-in only happens when it is empty.
    managed_termination_protection = "DISABLED"

    managed_scaling {
      status                    = "ENABLED"
      target_capacity           = 100
      minimum_scaling_step_size = 1
      maximum_scaling_step_size = 1
    }
  }
}

resource "aws_ecs_cluster_capacity_providers" "main" {
  cluster_name       = aws_ecs_cluster.main.name
  capacity_providers = [aws_ecs_capacity_provider.minecraft.name]
}
