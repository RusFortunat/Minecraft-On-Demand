output "cluster_name" {
  value = aws_ecs_cluster.main.name
}

output "service_name" {
  value = aws_ecs_service.minecraft.name
}

output "autoscaling_group_name" {
  value = aws_autoscaling_group.minecraft.name
}
