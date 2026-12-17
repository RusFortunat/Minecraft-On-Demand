# DNS for the server. The hosted zone is created with the domain, outside
# Terraform. The A record and query logging are added in #8.

data "aws_route53_zone" "main" {
  name = var.domain_name
}

locals {
  server_hostname = "${var.server_subdomain}.${var.domain_name}"
}
