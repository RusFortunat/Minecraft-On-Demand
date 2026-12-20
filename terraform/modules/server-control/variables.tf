variable "name" {
  description = "Name of the Lambda. Set by the caller, as the server and the backup job need it before the Lambda exists"
  type        = string
}

variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
}

variable "region" {
  description = "Region where the server runs"
  type        = string
}

variable "max_runtime_hours" {
  description = "Hours after which the server stops at the latest; a start that runs longer is an alarm"
  type        = number
}

# --- Telegram ---------------------------------------------------------------
variable "telegram_players_group_id" {
  description = "ID of the players' Telegram group"
  type        = string
}

variable "telegram_control_group_id" {
  description = "ID of the control room Telegram group"
  type        = string
}

# --- MCP server -------------------------------------------------------------
variable "mcp_users" {
  description = "GitHub logins that may use the MCP server, each with its role"
  type        = map(string)
}

# --- The server stack's parts, by name (names module) -----------------------
# They exist only while the server stack does; until then, starting fails.
variable "cluster_name" {
  description = "ECS cluster of the server"
  type        = string
}

variable "service_name" {
  description = "ECS service of the server"
  type        = string
}

variable "service_arn" {
  description = "ARN of the ECS service, which this Lambda may start and stop"
  type        = string
}

variable "autoscaling_group_name" {
  description = "Auto Scaling group of the server's instance"
  type        = string
}

variable "autoscaling_group_arn" {
  description = "ARN of that group; it may hold * for the ID AWS gives the group"
  type        = string
}

variable "server_hostname" {
  description = "Address players connect to"
  type        = string
}

# --- From the server-storage module -----------------------------------------
variable "world_volume_id" {
  description = "ID of the world volume"
  type        = string
}

variable "server_log_group_name" {
  description = "Log group of the Minecraft server, for the MCP server's logs tool"
  type        = string
}

variable "server_log_group_arn" {
  description = "ARN of that log group"
  type        = string
}

# --- From the alarms module -------------------------------------------------
variable "alarm_topic_arn" {
  description = "SNS topic that emails the escalated alarms"
  type        = string
}

variable "budget_name" {
  description = "Monthly budget, for the MCP server's costs tool"
  type        = string
}

# --- From the backup module -------------------------------------------------
variable "backup_bucket_name" {
  description = "Bucket with the world's backups, for the backup alarm and the MCP backups tool"
  type        = string
}

variable "backup_bucket_arn" {
  description = "ARN of the backup bucket"
  type        = string
}

# --- From the api module ----------------------------------------------------
variable "api_id" {
  description = "ID of the public HTTP API that this module adds its routes to"
  type        = string
}

variable "api_execution_arn" {
  description = "Execution ARN of that API, which may call the Lambda"
  type        = string
}

variable "api_url" {
  description = "Base URL of that API"
  type        = string
}

variable "api_stage_id" {
  description = "Stage of that API: the Telegram webhook is registered once it is live"
  type        = string
}

# --- From the auth module ---------------------------------------------------
variable "auth_issuer" {
  description = "The authorization server that MCP clients sign in at"
  type        = string
}

variable "auth_jwks_url" {
  description = "Where the MCP server gets the public key that checks tokens"
  type        = string
}
