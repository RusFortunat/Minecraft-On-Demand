variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
}

variable "region" {
  description = "Region where the server runs"
  type        = string
}

# --- Server -----------------------------------------------------------------
variable "domain_name" {
  description = "Hosted zone domain, e.g. example.com"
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

variable "java_heap_memory" {
  description = "Minecraft's Java heap in MiB"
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

# --- From the names module --------------------------------------------------
variable "cluster_name" {
  description = "Name of the ECS cluster"
  type        = string
}

variable "service_name" {
  description = "Name of the ECS service"
  type        = string
}

variable "autoscaling_group_name" {
  description = "Name of the Auto Scaling group"
  type        = string
}

variable "server_hostname" {
  description = "Address players connect to; the watchdog keeps its DNS record up to date"
  type        = string
}

# --- From the persistent stack ----------------------------------------------
variable "subnet_id" {
  description = "Subnet the instance starts in: the world volume's zone"
  type        = string
}

variable "security_group_id" {
  description = "Security group of the instance"
  type        = string
}

variable "world_volume_id" {
  description = "ID of the world volume, which the instance attaches at boot"
  type        = string
}

variable "world_volume_arn" {
  description = "ARN of the world volume"
  type        = string
}

variable "log_group_name" {
  description = "Log group of the Minecraft server and the watchdog"
  type        = string
}

variable "watchdog_repository_url" {
  description = "Image repository of the watchdog; the task uses its latest image"
  type        = string
}

# The watchdog and the boot script tell the groups through it.
variable "server_control_name" {
  description = "Name of the server-control Lambda"
  type        = string
}

variable "server_control_arn" {
  description = "ARN of the server-control Lambda, which the watchdog and the instance may call"
  type        = string
}
