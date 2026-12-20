# The names the two stacks agree on. Nothing is created here.
#
# The server stack finds what it needs of the persistent stack by these names
# (terraform/server/lookups.tf), and the persistent stack names the server's parts
# with them, also while the server stack is destroyed. Change a name here and both
# stacks follow; the resource it names is then made again.

data "aws_caller_identity" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id

  # --- In the persistent stack ----------------------------------------------
  server_control_name = "${var.project_name}-server-control"

  # Name of the world volume, and the Backup tag on its snapshots
  world_name = "${var.project_name}-world"

  log_group_name           = "/ecs/${var.project_name}"
  watchdog_repository_name = "${var.project_name}-watchdog"
  subnet_name              = "${var.project_name}-public"
  security_group_name      = "${var.project_name}-minecraft"

  # --- In the server stack --------------------------------------------------
  cluster_name           = var.project_name
  service_name           = "minecraft"
  autoscaling_group_name = var.project_name
  server_hostname        = "${var.server_subdomain}.${var.domain_name}"
}
