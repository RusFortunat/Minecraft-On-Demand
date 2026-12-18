# Minecraft On Demand

On-demand Minecraft server on AWS. The server runs on ECS with an EC2 instance
(`m8azn.xlarge`: 4 cores, up to 5 GHz, 16 GB) that exists only while someone plays. It is
started from a Telegram group and stops by itself when nobody is online.

- [Architecture](docs/architecture.md): how it works, start and stop, failure cases
- [Billing](docs/billing.md): what it costs, about $14 to $21 a month for 10 to 20 hours of play

## Layout

| Path | Purpose |
|---|---|
| `terraform/` | All AWS infrastructure (network, EBS, EC2, ECS, Route 53, Lambda, IAM) |
| `terraform/bootstrap/` | One-time setup of the S3 bucket that holds Terraform state |
| `terraform/backends/` | Per-environment backend config (`staging`, `prod`) |
| `lambda/bot/` | Telegram bot: starts and stops the server, posts messages and alarms |
| `docker/minecraft/` | Server config + docker-compose for local testing |
| `docker/watchdog/` | Sidecar: updates DNS on start, shuts down when idle |
| `docs/` | Architecture and billing |
| `.github/workflows/` | Builds and pushes the watchdog image |

## Prerequisites
- AWS account + CLI configured
- A domain with a Route 53 hosted zone
- Terraform >= 1.11
- Docker, only to test the server locally (`docker/minecraft/`)

## Terraform state setup

Terraform state lives in an S3 bucket, with S3-native locking (no DynamoDB).
That bucket has to exist before Terraform can store state in it, so it is
created by a separate config, `terraform/bootstrap/`, which keeps its own
state locally. Run it once per AWS account:

```sh
cd terraform/bootstrap
terraform init && terraform apply   # prints state_bucket
```

Then point the main config at the bucket, one state file per environment:

```sh
cd terraform
cp backends/staging.hcl.example backends/staging.hcl   # set bucket = state_bucket
terraform init -backend-config=backends/staging.hcl
```

Keep `terraform/bootstrap/terraform.tfstate` safe. It is gitignored, and
if it is lost the bucket must be re-imported before Terraform can manage it.

## Watchdog image

GitHub Actions builds the watchdog image and pushes it to ECR
([`.github/workflows/watchdog.yml`](.github/workflows/watchdog.yml)) whenever
`docker/watchdog/` changes on `main`. The server uses the new image from its next start.
The workflow logs in to AWS through a role that Terraform creates and that only `main` of
this repository may use; the AWS account needs GitHub's OIDC provider for it (see the
comment in `terraform/iam.tf`).

Once per setup, after the first `terraform apply`, tell the workflow which role to use and
build the first image. The server cannot start properly before it exists:

```sh
gh variable set AWS_WATCHDOG_ROLE_ARN --body "$(terraform -chdir=terraform output -raw github_watchdog_role_arn)"
gh workflow run watchdog.yml
```

## Telegram bot

1. Create the bot, add it to the group and store its token in AWS: steps 1 to 4 in
   [#23](https://github.com/RusFortunat/Minecraft-On-Demand/issues/23). Never commit
   the token. Terraform never stores it in its state either.
2. Set `telegram_group_id` in `terraform.tfvars` and run `terraform apply`. It creates
   the webhook secret and tells Telegram to send the group's commands to the bot, so the
   bot works as soon as the apply is done.

`terraform apply` connects the bot again whenever its address, the token or the secret
changes. For a new token, store it with `aws ssm put-parameter ... --overwrite` and apply;
for a new secret, raise `value_wo_version` in `terraform/lambda.tf` and apply.

The bot's tests need neither AWS nor Telegram: `python3 lambda/bot/test_handler.py`
