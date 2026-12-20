# --- In the persistent stack ------------------------------------------------
output "server_control_name" {
  value = local.server_control_name
}

output "world_name" {
  value = local.world_name
}

output "log_group_name" {
  value = local.log_group_name
}

output "watchdog_repository_name" {
  value = local.watchdog_repository_name
}

output "subnet_name" {
  value = local.subnet_name
}

output "security_group_name" {
  value = local.security_group_name
}

# --- In the server stack ----------------------------------------------------
output "cluster_name" {
  value = local.cluster_name
}

output "cluster_arn" {
  value = "arn:aws:ecs:${var.region}:${local.account_id}:cluster/${local.cluster_name}"
}

output "service_name" {
  value = local.service_name
}

output "service_arn" {
  value = "arn:aws:ecs:${var.region}:${local.account_id}:service/${local.cluster_name}/${local.service_name}"
}

output "autoscaling_group_name" {
  value = local.autoscaling_group_name
}

# The group's ARN holds an ID that exists only once the group does, so any ID
# with this name.
output "autoscaling_group_arn_pattern" {
  value = "arn:aws:autoscaling:${var.region}:${local.account_id}:autoScalingGroup:*:autoScalingGroupName/${local.autoscaling_group_name}"
}

output "server_hostname" {
  value = local.server_hostname
}
