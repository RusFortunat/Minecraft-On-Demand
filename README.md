# Minecraft On Demand

On-demand Minecraft server on AWS. The server runs on ECS with an EC2 instance
(`m8azn.xlarge`: 4 cores, up to 5 GHz, 16 GB) that exists only while someone plays. It is
started from a Telegram group or an AI assistant, and stops by itself when nobody is online.

- [Architecture](docs/architecture.md): how it works, start and stop, failure cases
- [Billing](docs/billing.md): what it costs, about $14 to $21 a month for 10 to 20 hours of play
- [MCP server](docs/mcp.md): start, stop and check the server from Claude, ChatGPT and other AI clients
- [Authorization server](docs/authorization.md): how people sign in with GitHub, and the tokens

## Layout

| Path | Purpose |
|---|---|
| `terraform/` | All AWS infrastructure: `main.tf` joins one module per part |
| `terraform/modules/` | The parts: network, server, backup, server-control, auth, alarms, api |
| `terraform/bootstrap/` | One-time setup of the S3 bucket that holds Terraform state |
| `terraform/backends/` | Per-environment backend config (`staging`, `prod`) |
| `lambda/server-control/` | Server control (TypeScript): the Telegram bot, alarms and checks; starts and stops the server |
| `lambda/server-control/src/mcp/` | MCP server for AI clients, in the same Lambda ([docs/mcp.md](docs/mcp.md)) |
| `lambda/auth/` | Authorization server: GitHub sign-in and tokens, its own Lambda ([docs/authorization.md](docs/authorization.md)) |
| `lambda/shared/` | Code that both Lambdas use: HTTP helpers, JWTs, units of time |
| `docker/minecraft/` | Server config + docker-compose for local testing |
| `docker/watchdog/` | Sidecar: updates DNS on start, shuts down when idle |
| `docs/` | Architecture, billing, the MCP server and the authorization server |
| `.github/workflows/` | Builds and pushes the watchdog image |

## Prerequisites
- AWS account + CLI configured
- A domain with a Route 53 hosted zone
- Terraform >= 1.11
- Docker, only to test the server locally (`docker/minecraft/`)
- Node.js >= 22.18, only to run the Lambdas' tests (`lambda/server-control/`, `lambda/auth/`)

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
comment in `terraform/modules/server/ecr.tf`).

Once per setup, after the first `terraform apply`, tell the workflow which role to use and
build the first image. The server cannot start properly before it exists:

```sh
gh variable set AWS_WATCHDOG_ROLE_ARN --body "$(terraform -chdir=terraform output -raw github_watchdog_role_arn)"
gh workflow run watchdog.yml
```

## Telegram bot

The bot serves two groups. Both may send every command and get the answers in their own
group.

| Group | Gets |
|---|---|
| Players' group (`telegram_players_group_id`) | Only the answers to its own `/start`, `/status` and `/stop`, and the server being up |
| Control room (`telegram_control_group_id`) | Everything: also the players' commands with their answers, why the server stopped, and every alarm |

Without a control room, everything goes to the players' group. Notifications of normal
events arrive without a sound; alarms start with 🚨 and ring; the most serious
ones also go by email (see [Telegram groups](docs/architecture.md#telegram-groups) and
[Alarms](docs/architecture.md#alarms)).

1. Create the bot, add it to the groups and store its token in AWS: steps 1 to 4 in
   [#23](https://github.com/RusFortunat/Minecraft-On-Demand/issues/23). Never commit
   the token. Terraform never stores it in its state either.
2. Set both group IDs in `terraform.tfvars` and run `terraform apply`. It creates
   the webhook secret and tells Telegram to send the groups' commands to the bot, so the
   bot works as soon as the apply is done.
3. After the first apply, AWS emails `budget_email` a confirmation for the alarm topic.
   Click its link: until then, the budget and the other
   [escalated alarms](docs/architecture.md#alarms) are not emailed.

To add a group later: add the bot to it, send `/status@<bot username>` there, and read
the group's ID from the bot's logs. The bot logs every chat it does not know. (`getUpdates`
from #23 no longer works once the webhook is set.)

```sh
aws logs filter-log-events --log-group-name /aws/lambda/minecraft-on-demand-server-control \
  --filter-pattern '"ignored a message from chat"' --query 'events[].message' --output text
```

If Telegram turns a group into a supergroup, its ID changes to one starting with `-100`.
Look it up the same way and apply again.

`terraform apply` connects the bot again whenever its address, the token or the secret
changes. For a new token, store it with `aws ssm put-parameter ... --overwrite` and apply;
for a new secret, raise `value_wo_version` in `terraform/modules/server-control/telegram.tf`
and apply.

The Lambdas are TypeScript that Node runs without a build step, so `terraform apply`
deploys the files as they are. Their tests need neither AWS, Telegram nor GitHub, only
Node 22.18 or later. The same in `lambda/auth/`:

```sh
cd lambda/server-control
npm install    # only for the type check: TypeScript and the AWS SDK's types
npm test
npm run check  # type check
```

## MCP server

People you trust can start, stop and check the server from their AI assistant: Claude,
ChatGPT, Cursor and other clients of the Model Context Protocol. They sign in with GitHub
at the project's own authorization server; only the logins in `mcp_users` get in, as a
player (status, players, start, stop) or the owner (also logs, backups and costs).

Setup in short: create a GitHub OAuth App and store its secret in SSM, set
`github_oauth_client_id` and `mcp_users` in `terraform.tfvars`, apply, then set the app's
callback URL to `terraform output oauth_callback_url`. The tools and the protocol are in
[docs/mcp.md](docs/mcp.md), the sign-in in [docs/authorization.md](docs/authorization.md).
