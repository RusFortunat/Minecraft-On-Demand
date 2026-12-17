variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
  default     = "minecraft-on-demand"
}

variable "aws_region" {
  description = "Region where the ECS cluster and EFS run"
  type        = string
  default     = "eu-central-1"
}

variable "vpc_cidr" {
  description = "CIDR block for the VPC; subnets are /24s carved from it"
  type        = string
  default     = "10.0.0.0/16"
}

variable "domain_name" {
  description = "Hosted zone domain, e.g. example.com"
  type        = string
}

variable "server_subdomain" {
  description = "Subdomain players connect to, e.g. mc -> mc.example.com"
  type        = string
  default     = "mc"
}

variable "minecraft_image" {
  description = "Container image for the Minecraft server"
  type        = string
  default     = "itzg/minecraft-server:latest"
}

variable "minecraft_whitelist" {
  description = "Java player names allowed to join; at least one is required. Set in terraform.tfvars (gitignored)."
  type        = list(string)
  default     = []

  validation {
    condition     = length(var.minecraft_whitelist) > 0
    error_message = "Set minecraft_whitelist in terraform.tfvars: an empty list would let anyone join the server."
  }
}

variable "instance_type" {
  description = "EC2 instance type for the server (x86_64). Adjust task_memory when changing it."
  type        = string
  default     = "m8azn.xlarge" # 4 cores, up to 5 GHz, 16 GB
}

variable "task_memory" {
  description = "Memory for the ECS task in MiB. Leave about 2 GB of the instance for the OS and the ECS agent, or the task cannot be placed."
  type        = number
  default     = 14336
}

variable "shutdown_idle_minutes" {
  description = "Minutes with zero players before the watchdog stops the server"
  type        = number
  default     = 10
}

variable "max_runtime_hours" {
  description = "Hours after which the watchdog stops the server even with players online, as a cost limit"
  type        = number
  default     = 12
}
