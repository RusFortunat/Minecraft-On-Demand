#!/usr/bin/env bash
# Builds the watchdog image and pushes it to ECR. Run it after the first
# `terraform apply` (which creates the repository) and after each change here.
# The next server start pulls the new image.
set -euo pipefail
cd "$(dirname "$0")"

repo=$(terraform -chdir=../../terraform output -raw watchdog_repository_url)
registry=${repo%%/*}
region=$(cut -d. -f4 <<<"$registry") # <account>.dkr.ecr.<region>.amazonaws.com

aws ecr get-login-password --region "$region" |
  docker login --username AWS --password-stdin "$registry"
# Without provenance the push is a single image. Otherwise ECR also gets untagged
# parts, which its cleanup rule (terraform/ecr.tf) targets.
docker build --platform linux/amd64 --provenance=false -t "$repo:latest" .
docker push "$repo:latest"
