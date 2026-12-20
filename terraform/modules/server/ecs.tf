# ECS cluster, task definition and service for the Minecraft server.
# The service sits at desired_count = 0; the server-control Lambda scales it
# to 1 and the watchdog sidecar scales it back to 0 when idle.

locals {
  game_port = 25565

  # Reuse the same settings as local docker-compose (docker/minecraft/server.env).
  server_env = {
    for kv in regexall("(?m)^([A-Z_]+)=(.*)$", file("${path.root}/../docker/minecraft/server.env")) :
    kv[0] => trimspace(kv[1])
  }

  # Never empty: the root variables.tf rejects an empty list.
  whitelist_env = {
    ENABLE_WHITELIST  = "true"
    ENFORCE_WHITELIST = "true"
    WHITELIST         = join(",", var.minecraft_whitelist)
  }

  minecraft_env = merge(local.server_env, local.whitelist_env, {
    EULA = "TRUE"
    TYPE = "VANILLA"
    # JVM heap: ~75% of the task memory, leaving room for the JVM and OS.
    MEMORY = "${floor(var.task_memory * 0.75)}M"
  })

  watchdog_env = {
    AWS_REGION            = var.region
    ECS_CLUSTER           = aws_ecs_cluster.main.name
    ECS_SERVICE           = local.ecs_service_name
    ASG_NAME              = aws_autoscaling_group.minecraft.name
    HOSTED_ZONE_ID        = data.aws_route53_zone.main.zone_id
    SERVER_HOSTNAME       = local.server_hostname
    BOT_FUNCTION          = var.server_control_name
    SHUTDOWN_IDLE_MINUTES = tostring(var.shutdown_idle_minutes)
    MAX_RUNTIME_HOURS     = tostring(var.max_runtime_hours)
  }
}

resource "aws_ecs_cluster" "main" {
  name = var.project_name
}

resource "aws_cloudwatch_log_group" "minecraft" {
  name              = "/ecs/${var.project_name}"
  retention_in_days = 7
}

# The empty lists and the hostPort are what AWS fills in by itself. They are
# written out so that the plan matches what AWS returns: without them the task
# definition was replaced on every plan, and with it every IAM policy that names
# the service showed as changed.
resource "aws_ecs_task_definition" "minecraft" {
  family                   = var.project_name
  requires_compatibilities = ["EC2"]
  network_mode             = "host"          # players connect to the instance's public IP
  memory                   = var.task_memory # no cpu limit: the task may use every core
  execution_role_arn       = aws_iam_role.ecs_execution.arn
  task_role_arn            = aws_iam_role.ecs_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  volume {
    name      = "data"
    host_path = "${local.world_mount_point}/data"
  }

  container_definitions = jsonencode([
    {
      name      = "minecraft"
      image     = var.minecraft_image
      essential = true

      # In host mode the host port is the container port.
      portMappings = [{
        containerPort = local.game_port
        hostPort      = local.game_port
        protocol      = "tcp"
      }]

      environment = [
        for k, v in local.minecraft_env : { name = k, value = v }
      ]

      mountPoints = [{
        sourceVolume  = "data"
        containerPath = "/data"
      }]

      systemControls = []
      volumesFrom    = []

      # Seconds the server gets to save the world on stop (default is 30).
      stopTimeout = 120

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.minecraft.name
          awslogs-region        = var.region
          awslogs-stream-prefix = "minecraft"
        }
      }
    },
    {
      name  = "watchdog"
      image = "${aws_ecr_repository.watchdog.repository_url}:latest"

      # If the watchdog dies, restart the whole task: a server without it
      # would never shut down and keep costing money.
      essential = true

      environment = [
        for k, v in local.watchdog_env : { name = k, value = v }
      ]

      mountPoints    = []
      portMappings   = []
      systemControls = []
      volumesFrom    = []

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.minecraft.name
          awslogs-region        = var.region
          awslogs-stream-prefix = "watchdog"
        }
      }
    },
  ])
}

resource "aws_ecs_service" "minecraft" {
  name            = local.ecs_service_name
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.minecraft.arn
  desired_count   = 0

  # Starts the EC2 instance when the task needs one (see ec2.tf).
  capacity_provider_strategy {
    capacity_provider = aws_ecs_capacity_provider.minecraft.name
    weight            = 1
  }

  # Never run two tasks at once: both would write the same world.
  deployment_minimum_healthy_percent = 0
  deployment_maximum_percent         = 100

  # desired_count is changed at runtime by the Lambda and the watchdog.
  lifecycle {
    ignore_changes = [desired_count]
  }

  # The cluster must know the capacity provider before the service uses it.
  depends_on = [aws_ecs_cluster_capacity_providers.main]
}
