variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
  default     = "minecraft-on-demand"
}

variable "aws_region" {
  description = "Region where the server runs"
  type        = string
  default     = "eu-central-1"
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
  default     = "r8a.xlarge" # 4 cores, up to 4.5 GHz, 32 GB: room for the modpack
}

variable "task_memory" {
  description = "Memory for the ECS task in MiB. Leave about 2 GB of the instance for the OS and the ECS agent, or the task cannot be placed."
  type        = number
  default     = 30720
}

variable "java_heap_memory" {
  description = "Minecraft's Java heap in MiB. The rest of the task's memory is for Java itself (mods load a lot of code) and the watchdog."
  type        = number
  default     = 16384

  validation {
    condition     = var.java_heap_memory <= var.task_memory - 4096
    error_message = "Leave at least 4 GB of task_memory beside the heap."
  }
}

variable "shutdown_idle_minutes" {
  description = "Minutes with zero players before the watchdog stops the server"
  type        = number
  default     = 10
}

variable "max_runtime_hours" {
  description = "Hours after which the watchdog stops the server even with players online, as a cost limit. The persistent stack's bot and backup job rely on it too."
  type        = number
  default     = 12
}
