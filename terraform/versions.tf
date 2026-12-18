terraform {
  required_version = ">= 1.11" # write-only arguments, for the webhook secret

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.0"
    }
    # Makes the webhook secret (lambda.tf)
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
  }

  # Partial config: bucket, key and region come from backends/<env>.hcl
  #   terraform init -backend-config=backends/staging.hcl
  backend "s3" {
    encrypt      = true
    use_lockfile = true # S3-native locking, no DynamoDB needed
  }
}
