variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
}

variable "client_routes" {
  description = "Routes that AI clients call (MCP server, sign-in), each as \"METHOD /path\". Throttled tighter than the Telegram webhook"
  type        = list(string)
}
