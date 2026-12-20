terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
      # us_east_1: where AWS records root sign-ins and most other sign-ins
      # (cloudtrail.tf)
      configuration_aliases = [aws.us_east_1]
    }
  }
}
