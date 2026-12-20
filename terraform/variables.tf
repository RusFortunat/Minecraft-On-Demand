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

variable "availability_zone" {
  description = "Zone for the instance and the world volume, which must be in the same one. Cannot be changed later without moving the world through a snapshot."
  type        = string
  default     = "eu-central-1a"
}

variable "world_volume_size" {
  description = "Size of the world volume in GiB. It can be increased at any time (used from the next start) but never decreased."
  type        = number
  default     = 50
}

variable "backup_schedule" {
  description = "When to back up the world (EventBridge cron, UTC). If the server is running, the backup waits until it is off."
  type        = string
  default     = "cron(0 10 ? * MON *)" # after the weekend
}

variable "backup_count" {
  description = "Number of checked backups of the world to keep"
  type        = number
  default     = 2

  validation {
    condition     = var.backup_count >= 1
    error_message = "Keep at least one backup."
  }
}

variable "vpc_cidr" {
  description = "CIDR block for the VPC; the subnet is a /24 carved from it"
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

variable "github_oidc_subject_prefix" {
  description = "Start of the OIDC subject that GitHub gives this repository's workflows; its main branch may push the watchdog image. It contains the owner's and the repository's IDs, so a renamed or re-created repository gets no access. Read it with: gh api repos/<owner>/<repo>/actions/oidc/customization/sub -q .sub_claim_prefix"
  type        = string
  default     = "repo:RusFortunat@20585425/Minecraft-On-Demand@1284355971"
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

variable "telegram_players_group_id" {
  description = "ID of the players' Telegram group (a negative number, in quotes). It may use the bot, but gets only the answers to its own commands and the server being up. While both groups are empty, the bot ignores all commands and only logs its messages. Set in terraform.tfvars (gitignored)."
  type        = string
  default     = ""
}

variable "telegram_control_group_id" {
  description = "ID of the control room Telegram group (a negative number, in quotes). It may use the bot and gets every message: its own answers, the players' commands, the server being up or stopped, backups and all alarms. While empty, these go to the players' group. Set in terraform.tfvars (gitignored)."
  type        = string
  default     = ""
}

variable "budget_email" {
  description = "Address for the budget and the other escalated alarms (modules/alarms). Set in terraform.tfvars (gitignored)."
  type        = string
  default     = ""

  validation {
    condition     = can(regex("^[^@ ]+@[^@ ]+$", var.budget_email))
    error_message = "Set budget_email in terraform.tfvars, so that somebody is told if the costs get out of hand."
  }
}

variable "monthly_budget_usd" {
  description = "Monthly AWS cost in US dollars, including tax, above which an email is sent. The default is a bit more than 20 hours of play (docs/billing.md)."
  type        = number
  default     = 25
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

# --- Authorization server and MCP server (modules/auth, modules/server-control) -
variable "github_oauth_client_id" {
  description = "Client ID of the GitHub OAuth App that people sign in with at the authorization server. Not a secret; its client secret is stored in SSM by hand (docs/authorization.md)."
  type        = string
  default     = ""
}

variable "mcp_users" {
  description = "GitHub logins that may use the MCP server, each with its role: \"owner\" (every tool) or \"player\" (status, players, start, stop)."
  type        = map(string)
  default     = {}

  validation {
    condition     = alltrue([for role in values(var.mcp_users) : contains(["owner", "player"], role)])
    error_message = "Each role in mcp_users must be \"owner\" or \"player\"."
  }
}
