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

## Prerequisites
- AWS account + CLI configured
- A domain with a Route 53 hosted zone
- Terraform >= 1.10, Docker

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

The watchdog runs from a private ECR repository that Terraform creates. Push the
image after the first `terraform apply`, before the server is started, and again
after each change in `docker/watchdog/`:

```sh
docker/watchdog/push.sh
```

## Telegram bot

1. Create the bot, add it to the group and store its token in AWS: steps 1 to 4 in
   [#23](https://github.com/RusFortunat/Minecraft-On-Demand/issues/23). Never commit
   the token.
2. Set `telegram_group_id` in `terraform.tfvars` and run `terraform apply`.
3. Connect Telegram to the Lambda. Repeat this if the token or the bot's address changes:

   ```sh
   lambda/bot/connect.sh
   ```

The bot's tests need neither AWS nor Telegram: `python3 lambda/bot/test_handler.py`
