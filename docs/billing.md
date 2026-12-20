# Billing

What the server costs on AWS. **These are calculated estimates, not a real bill**; they
will be compared with one after the full test (issue #10).

Prices are on-demand prices for eu-central-1 in US dollars, taken from the AWS Price List
API on 2026-12-17. They exclude tax unless stated; "with VAT" adds 19%.

## Summary

| Play time per month | Without VAT | With VAT |
|---|---|---|
| 0 hours (server never started) | $10.75 | $12.79 |
| 10 hours | $15.25 | **$18.15** |
| 20 hours | $19.75 | **$23.51** |

This assumes 2-hour sessions, a 100 GB volume and 10 GB of stored backups. Play time is how long the server is in use,
not the sum over all players: five friends playing together for two hours is two hours.

## While the server runs

Billed per second, from the moment the instance starts until it is terminated.

| Resource | Price | Per hour |
|---|---|---|
| EC2 `r8a.xlarge` | $0.3854 per hour | $0.3854 |
| Public IPv4 address | $0.005 per hour | $0.0050 |
| The instance's own 30 GB gp3 disk | $0.0952 per GB-month | $0.0039 |
| **Total** | | **$0.3943** ($0.47 with VAT) |

### Per session

A session is billed for longer than people play:

| Phase | Minutes |
|---|---|
| Startup (assumption, not measured yet) | 5 |
| Idle time before the watchdog stops the server | 10 |
| Saving the world and shutting down (assumption) | 2 |
| **Extra per session** | **17** |

| | Without VAT | With VAT |
|---|---|---|
| Extra 17 minutes | $0.11 | $0.13 |
| 2-hour session including the extra time | $0.90 | $1.07 |

Two hours in one session are therefore cheaper than two sessions of one hour. A start
that nobody joins costs only the extra time.

## While the server is off

Billed all month, whether anyone plays or not.

| Resource | Price | Assumed use | Per month |
|---|---|---|---|
| World volume (EBS gp3) | $0.0952 per GB-month | 100 GB | $9.52 |
| World backups (S3 Standard) | $0.0245 per GB-month | 10 GB (two archives) | $0.25 |
| Weekly backup job (`t3.small`, a temporary 100 GB volume and a 110 GB disk to unpack on) | about $0.05 per hour | 1 hour a week (assumption) | $0.22 |
| Route 53 hosted zone | $0.50 per month | 1 zone | $0.50 |
| Domain (`.click`) | $3.00 per year | 1 domain | $0.25 |
| ECR image storage | $0.10 per GB-month | 0.06 GB (the 5 kept images share almost all of it) | $0.01 |
| Terraform state in S3 | $0.0245 per GB-month | a few KB | $0.00 |
| **Total** | | | **$10.75** ($12.79 with VAT) |

The volume is billed for its full size, however little of it is used. Backups are billed
for what they store: each one is a full compressed archive of the used space, so two
backups of a 10 GB world are about 10 GB. Moving them to a cheaper storage class is worth
it only once they are much larger. If the server is running when the backup is due, the job waits for it,
which costs $0.03 per hour.

### A larger volume

Total per month with VAT:

| Volume | Stored backups | 0 hours | 10 hours | 20 hours |
|---|---|---|---|---|
| 50 GB | 10 GB | $7.06 | $13.90 | $20.74 |
| 100 GB (current) | 10 GB | $12.79 | $19.63 | $26.47 |
| 200 GB | 20 GB | $24.54 | $31.39 | $38.23 |

## Usage-based costs

Expected to be zero or a few cents at this size.

| Resource | Price | Why it stays small |
|---|---|---|
| Internet traffic to players | $0.09 per GB | The first 100 GB a month are free |
| Traffic into AWS | free | |
| CloudWatch Logs | $0.63 per GB written, $0.0324 per GB-month stored | Two small text logs, kept for 7 days |
| Route 53 queries | $0.40 per million | A few hundred a day |
| Server-control Lambda | $0.20 per million requests, $0.0000167 per GB-second | Free up to 1 million requests and 400,000 GB-seconds a month. The check every 5 minutes is about 9,000 short requests |
| HTTP API | $1.20 per million requests | One request per command, a few per MCP tool call |
| Auth Lambda and its DynamoDB table | Lambda as above; DynamoDB about $1 per million writes | Pennies at most: a write per sign-in and per hour of use. MCP tool calls run in the server-control Lambda |
| Bot token in SSM Parameter Store | free (standard tier) | |
| Telegram bot | free | |

ECS itself is free; only the instance it uses is billed.

## If the server does not stop

| Case | Without VAT | With VAT |
|---|---|---|
| Runs until the watchdog's 12-hour limit | $6.04 | $7.19 |
| Runs until the instance's own 13-hour limit, because the watchdog never worked | $6.55 | $7.79 |
| Runs a whole month because both limits failed | $368 | $437 |

See [When something fails](architecture.md#when-something-fails) for the limits and the
bot's alarms.

**Budget alert:** AWS sends an email when the account's cost for the month passes $25
including tax (`monthly_budget_usd`), and again at $50, and the bot posts it in the
control room. The email is free and independent of the bot, but it does not stop the
server, and AWS cost data can be several hours old.

**Alarms:** the CloudTrail trail for the sign-in alarms costs a few cents a month for its
logs in S3; its management events are free. The alarm topic's emails and the EventBridge
rules cost nothing at this volume.

## Other instance types

Total per month under the same assumptions, with VAT:

| Instance | CPU | Memory | Per hour, without VAT | 10 hours | 20 hours |
|---|---|---|---|---|---|
| `r8a.xlarge` (current) | 4 cores, up to 4.5 GHz | 32 GB | $0.3854 | $18.15 | $23.51 |
| `m8a.2xlarge` | 8 cores, up to 4.5 GHz | 32 GB | $0.5832 | $20.84 | $28.88 |
| `m8azn.3xlarge` | 12 cores, up to 5 GHz | 48 GB | $1.4840 | $33.07 | $53.36 |
| `m8azn.xlarge` (until the modpack) | 4 cores, up to 5 GHz | 16 GB | $0.4947 | $19.63 | $26.48 |

The modpack needs a 16 GB Java heap (`java_heap_memory`), so 32 GB is the smallest
instance that fits. More cores help when several players explore new land at once. To
switch, set `instance_type`, and `task_memory` to the instance's memory minus 2 GB.

## Updating this page

1. Look up current prices in the [AWS Pricing Calculator](https://calculator.aws/) or with
   `aws pricing get-products --region us-east-1`.
2. Replace the assumed startup time with the measured one from issue #10.
3. Compare with the real bill in the AWS console under Billing, Cost Explorer. The
   console is free; each Cost Explorer request from the command line costs $0.01.
