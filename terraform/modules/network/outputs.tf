output "vpc_id" {
  value = aws_vpc.main.id
}

output "subnet_id" {
  value = aws_subnet.public.id
}

output "server_security_group_id" {
  value = aws_security_group.minecraft.id
}
