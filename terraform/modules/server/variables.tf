variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
}

variable "region" {
  description = "Region where the server runs"
  type        = string
}

variable "availability_zone" {
  description = "Zone of the world volume; the instance's subnet must be in it"
  type        = string
}

# --- From the network module ------------------------------------------------
variable "subnet_id" {
  description = "Subnet the instance starts in"
  type        = string
}

variable "security_group_id" {
  description = "Security group of the instance"
  type        = string
}

# --- Server -----------------------------------------------------------------
variable "world_volume_size" {
  description = "Size of the world volume in GiB"
  type        = number
}

variable "domain_name" {
  description = "Hosted zone domain, e.g. example.com"
  type        = string
}

variable "server_subdomain" {
  description = "Subdomain players connect to, e.g. mc -> mc.example.com"
  type        = string
}

variable "minecraft_image" {
  description = "Container image for the Minecraft server"
  type        = string
}

variable "minecraft_whitelist" {
  description = "Java player names allowed to join"
  type        = list(string)
}

variable "instance_type" {
  description = "EC2 instance type for the server (x86_64)"
  type        = string
}

variable "task_memory" {
  description = "Memory for the ECS task in MiB"
  type        = number
}

variable "shutdown_idle_minutes" {
  description = "Minutes with zero players before the watchdog stops the server"
  type        = number
}

variable "max_runtime_hours" {
  description = "Hours after which the watchdog stops the server even with players online"
  type        = number
}

variable "github_oidc_subject_prefix" {
  description = "Start of the OIDC subject of this repository's GitHub workflows, which push the watchdog image"
  type        = string
}

# --- The server-control Lambda ----------------------------------------------
# The watchdog and the boot script tell the groups through it.
variable "server_control_name" {
  description = "Name of the server-control Lambda. By name, as the Lambda depends on this module"
  type        = string
}

variable "server_control_arn" {
  description = "ARN of the server-control Lambda, which the watchdog and the instance may call"
  type        = string
}
