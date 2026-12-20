# Weekly backup of the world. A schedule starts a small temporary instance that
# waits until the server is off, takes a snapshot, restores it to a temporary volume and checks the world files
# on it. Old snapshots are deleted only after the new one has passed. The
# instance then terminates itself. See backup/user_data.sh.tftpl.

data "aws_ssm_parameter" "al2023_ami" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

# Outbound only: the instance calls AWS APIs and accepts no connections.
resource "aws_security_group" "backup" {
  name        = "${var.project_name}-backup"
  description = "Weekly backup instance"
  vpc_id      = aws_vpc.main.id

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

  network_interfaces {
    subnet_id                   = aws_subnet.public.id
    security_groups             = [aws_security_group.backup.id]
    associate_public_ip_address = true
    delete_on_termination       = true
  }

  user_data = base64encode(templatefile("${path.module}/backup/user_data.sh.tftpl", {
    region            = var.aws_region
    availability_zone = var.availability_zone
    project           = var.project_name
    name              = local.backup_name
    volume_id         = aws_ebs_volume.world.id
    keep              = var.backup_count
    wait_hours        = var.max_runtime_hours + 1 # the server is off by then
    log_group         = aws_cloudwatch_log_group.minecraft.name
    bot               = local.server_control_name
    check_world       = file("${path.module}/backup/check_world.py")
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

# Roles are in iam.tf.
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
