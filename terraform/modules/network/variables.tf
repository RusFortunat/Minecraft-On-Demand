variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
}

variable "vpc_cidr" {
  description = "CIDR block for the VPC; the subnet is a /24 carved from it"
  type        = string
}

variable "availability_zone" {
  description = "Zone of the subnet: the instance and the world volume must be in it"
  type        = string
}
