variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
}

variable "region" {
  description = "Region where the server runs"
  type        = string
}

variable "github_oauth_client_id" {
  description = "Client ID of the GitHub OAuth App that people sign in with"
  type        = string
}

variable "resources" {
  description = "Who gets tokens for what: each resource's URL, name, scope and the GitHub logins that may sign in for it"
  type = list(object({
    url   = string
    name  = string
    scope = string
    users = list(string)
  }))
}

# --- Where it posts the people it turned away -------------------------------
variable "notify_function_name" {
  description = "Name of the Lambda that posts in the control room (server-control)"
  type        = string
}

variable "notify_function_arn" {
  description = "ARN of that Lambda"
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
  description = "Base URL of that API, which is also the issuer of the tokens"
  type        = string
}
