output "vpc_id" {
  value = aws_vpc.main.id
}

output "public_subnet_id" {
  value = aws_subnet.public.id
}

output "minecraft_security_group_id" {
  value = aws_security_group.minecraft.id
}

output "world_volume_id" {
  value = aws_ebs_volume.world.id
}

output "ecs_cluster_name" {
  value = aws_ecs_cluster.main.name
}

output "ecs_service_name" {
  value = aws_ecs_service.minecraft.name
}

output "autoscaling_group_name" {
  value = aws_autoscaling_group.minecraft.name
}

output "watchdog_repository_url" {
  value = aws_ecr_repository.watchdog.repository_url
}

output "server_address" {
  value = local.server_hostname
}
