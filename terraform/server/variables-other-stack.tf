# Settings of the persistent stack (../persistent/variables.tf). Both stacks read
# the same terraform/terraform.tfvars; these are declared here only so that
# Terraform does not warn about them. This stack never uses them.

variable "availability_zone" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "world_volume_size" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "backup_schedule" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "backup_count" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "vpc_cidr" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "github_oidc_subject_prefix" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "telegram_players_group_id" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "telegram_control_group_id" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "budget_email" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "monthly_budget_usd" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "github_oauth_client_id" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}

variable "mcp_users" {
  description = "Read by the persistent stack only"
  type        = any
  default     = null
}
