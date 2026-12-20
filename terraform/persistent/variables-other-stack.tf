# Settings of the server stack (../server/variables.tf). Both stacks read the same
# terraform/terraform.tfvars; these are declared here only so that Terraform does
# not warn about them. This stack never uses them.

variable "minecraft_image" {
  description = "Read by the server stack only"
  type        = any
  default     = null
}

variable "minecraft_whitelist" {
  description = "Read by the server stack only"
  type        = any
  default     = null
}

variable "instance_type" {
  description = "Read by the server stack only"
  type        = any
  default     = null
}

variable "task_memory" {
  description = "Read by the server stack only"
  type        = any
  default     = null
}

variable "java_heap_memory" {
  description = "Read by the server stack only"
  type        = any
  default     = null
}

variable "shutdown_idle_minutes" {
  description = "Read by the server stack only"
  type        = any
  default     = null
}
