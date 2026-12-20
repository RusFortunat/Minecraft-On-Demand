output "ecs_cluster_name" {
  value = module.server.cluster_name
}

output "ecs_service_name" {
  value = module.server.service_name
}

output "autoscaling_group_name" {
  value = module.server.autoscaling_group_name
}

output "server_address" {
  value = module.names.server_hostname
}
