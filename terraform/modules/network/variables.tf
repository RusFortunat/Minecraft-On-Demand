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

# --- From the names module: the server stack finds these by name ------------
variable "subnet_name" {
  description = "Name tag of the public subnet"
  type        = string
}

variable "security_group_name" {
  description = "Name of the server's security group"
  type        = string
}
