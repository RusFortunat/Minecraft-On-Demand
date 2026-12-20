# Weekly backup of the world to S3. A schedule starts a small temporary instance
# that waits until the server is off, archives the world from a snapshot to the
# bucket (bucket.tf), unpacks the archive again and checks the world in it. Old
# archives are deleted only after the new one has passed. The instance then
# terminates itself. See user_data.sh.tftpl; roles in roles.tf.

locals {
  # The instance's own disk holds the OS and the unpacked archive for the check,
  # which is never bigger than the world volume.
  os_disk_gib = 10
}

data "aws_caller_identity" "current" {}

data "aws_ssm_parameter" "al2023_ami" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

# Outbound only: the instance calls AWS APIs and accepts no connections.
resource "aws_security_group" "backup" {
  name        = "${var.project_name}-backup"
  description = "Weekly backup instance"
  vpc_id      = var.vpc_id

  tags = {
    Name = "${var.project_name}-backup"
  }
}

resource "aws_vpc_security_group_egress_rule" "backup" {
  security_group_id = aws_security_group.backup.id
  description       = "All outbound"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_launch_template" "backup" {
  name                                 = "${var.project_name}-backup"
  image_id                             = data.aws_ssm_parameter.al2023_ami.insecure_value
  instance_type                        = "t3.small"
  instance_initiated_shutdown_behavior = "terminate"
  update_default_version               = true

  iam_instance_profile {
    arn = aws_iam_instance_profile.backup.arn
  }

  block_device_mappings {
    device_name = "/dev/xvda"

    ebs {
      volume_size           = var.world_volume_size + local.os_disk_gib
      volume_type           = "gp3"
      encrypted             = true
      delete_on_termination = true
    }
  }

  network_interfaces {
    subnet_id                   = var.subnet_id
    security_groups             = [aws_security_group.backup.id]
    associate_public_ip_address = true
    delete_on_termination       = true
  }

  user_data = base64encode(templatefile("${path.module}/user_data.sh.tftpl", {
    region            = var.region
    availability_zone = var.availability_zone
    project           = var.project_name
    name              = var.world_name
    volume_id         = var.world_volume_id
    bucket            = aws_s3_bucket.backups.id
    keep              = var.backup_count
    wait_hours        = var.max_runtime_hours + 1 # the server is off by then
    log_group         = var.log_group_name
    bot               = var.server_control_name
    check_world       = file("${path.module}/check_world.py")
  }))

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required" # IMDSv2 only
  }

  # Provider default_tags don't reach what is launched from the template.
  dynamic "tag_specifications" {
    for_each = ["instance", "volume"]

    content {
      resource_type = tag_specifications.value

      tags = {
        Name    = "${var.project_name}-backup"
        Project = var.project_name
      }
    }
  }
}

resource "aws_scheduler_schedule" "backup" {
  name                = "${var.project_name}-backup"
  description         = "Weekly backup of the Minecraft world"
  schedule_expression = var.backup_schedule

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = "arn:aws:scheduler:::aws-sdk:ec2:runInstances"
    role_arn = aws_iam_role.backup_schedule.arn

    input = jsonencode({
      MinCount = 1
      MaxCount = 1
      LaunchTemplate = {
        LaunchTemplateId = aws_launch_template.backup.id
        Version          = "$Default"
      }
    })
  }
}
