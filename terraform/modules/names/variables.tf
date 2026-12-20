variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
}

variable "region" {
  description = "Region where the server runs"
  type        = string
}

variable "domain_name" {
  description = "Hosted zone domain, e.g. example.com"
  type        = string
}

variable "server_subdomain" {
  description = "Subdomain players connect to, e.g. mc -> mc.example.com"
  type        = string
}
