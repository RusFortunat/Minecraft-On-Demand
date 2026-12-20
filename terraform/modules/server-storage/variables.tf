variable "project_name" {
  description = "Prefix used for naming resources"
  type        = string
}

variable "availability_zone" {
  description = "Zone of the world volume; the server's instance must start in it"
  type        = string
}

variable "world_volume_size" {
  description = "Size of the world volume in GiB"
  type        = number
}

variable "github_oidc_subject_prefix" {
  description = "Start of the OIDC subject of this repository's GitHub workflows, which push the watchdog image"
  type        = string
}

# --- From the names module --------------------------------------------------
variable "world_name" {
  description = "Name of the world volume"
  type        = string
}

variable "log_group_name" {
  description = "Name of the server's log group"
  type        = string
}

variable "watchdog_repository_name" {
  description = "Name of the watchdog's image repository"
  type        = string
}
