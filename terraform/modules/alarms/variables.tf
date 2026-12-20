variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
}

variable "region" {
  description = "Region where the server runs; the sign-ins recorded in us-east-1 are passed on to it"
  type        = string
}

variable "email" {
  description = "Address for the budget and the other escalated alarms"
  type        = string
}

variable "monthly_budget_usd" {
  description = "Monthly AWS cost in US dollars, including tax, above which an alarm is raised"
  type        = number
}

# --- From the server module -------------------------------------------------
variable "cluster_arn" {
  description = "ECS cluster whose containers running out of memory raise an alarm"
  type        = string
}

# --- The server-control Lambda, which posts the alarms ----------------------
variable "server_control_name" {
  description = "Name of the server-control Lambda"
  type        = string
}

variable "server_control_arn" {
  description = "ARN of the server-control Lambda"
  type        = string
}
