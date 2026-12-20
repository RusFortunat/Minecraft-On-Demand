variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
}

variable "region" {
  description = "Region where the server runs"
  type        = string
}

variable "availability_zone" {
  description = "Zone of the world volume; the temporary volume is made there too"
  type        = string
}

variable "backup_schedule" {
  description = "When to back up the world (EventBridge cron, UTC)"
  type        = string
}

variable "backup_count" {
  description = "Number of checked backups of the world to keep"
  type        = number
}

variable "max_runtime_hours" {
  description = "Hours after which the server stops at the latest; the backup waits this long for it"
  type        = number
}

# --- From the network module ------------------------------------------------
variable "subnet_id" {
  description = "Subnet the backup instance starts in: the world volume's zone"
  type        = string
}

variable "vpc_id" {
  description = "VPC that the backup instance's security group belongs to"
  type        = string
}

# --- From the server-storage module -----------------------------------------
variable "world_volume_size" {
  description = "Size of the world volume in GiB; the backup instance's disk is a bit larger"
  type        = number
}

variable "world_volume_id" {
  description = "ID of the world volume to back up"
  type        = string
}

variable "world_volume_arn" {
  description = "ARN of the world volume, which only this module may snapshot"
  type        = string
}

variable "world_name" {
  description = "Name of the world volume, and the Backup tag on its snapshots"
  type        = string
}

variable "log_group_name" {
  description = "Log group the backup job writes its result to"
  type        = string
}

variable "log_group_arn" {
  description = "ARN of that log group"
  type        = string
}

# --- The server-control Lambda, which posts the result ----------------------
variable "server_control_name" {
  description = "Name of the server-control Lambda"
  type        = string
}

variable "server_control_arn" {
  description = "ARN of the server-control Lambda"
  type        = string
}
