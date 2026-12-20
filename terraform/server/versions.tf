terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }

  # Partial config: bucket, key and region come from ../backends/<env>-server.hcl,
  # a state of its own next to the persistent stack's
  #   terraform init -backend-config=../backends/staging-server.hcl
  backend "s3" {
    encrypt      = true
    use_lockfile = true # S3-native locking, no DynamoDB needed
  }
}
