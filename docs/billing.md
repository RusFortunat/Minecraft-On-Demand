# Billing

What the server costs on AWS. **These are calculated estimates, not a real bill**; they
will be compared with one after the full test (issue #10).

Prices are on-demand prices for eu-central-1 in US dollars, taken from the AWS Price List
API on 2026-12-17. They exclude tax unless stated; "with VAT" adds 19%.

## Summary

| Play time per month | Without VAT | With VAT |
|---|---|---|
| 0 hours (server never started) | $1.24 | $1.48 |
| 10 hours | $6.99 | **$8.32** |
| 20 hours | $12.74 | **$15.16** |

This assumes 2-hour sessions and a 1 GB world. Play time is how long the server is in use,
not the sum over all players: five friends playing together for two hours is two hours.

## While the server runs

Billed per second, from the moment the instance starts until it is terminated.

| Resource | Price | Per hour |
|---|---|---|
| EC2 `m8azn.xlarge` | $0.49466 per hour | $0.4947 |
| Public IPv4 address | $0.005 per hour | $0.0050 |
| 30 GB gp3 disk | $0.0952 per GB-month | $0.0039 |
| **Total** | | **$0.5036** ($0.60 with VAT) |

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
| Extra 17 minutes | $0.14 | $0.17 |
| 2-hour session including the extra time | $1.15 | $1.37 |

Two hours in one session are therefore cheaper than two sessions of one hour. A start
that nobody joins costs only the extra time.

## While the server is off

Billed all month, whether anyone plays or not.

| Resource | Price | Assumed use | Per month |
|---|---|---|---|
| Route 53 hosted zone | $0.50 per month | 1 zone | $0.50 |
| EFS Standard storage | $0.36 per GB-month | 1 GB | $0.36 |
| Domain (`.click`) | $3.00 per year | 1 domain | $0.25 |
| EFS backups | $0.06 per GB-month | 2 GB | $0.12 |
| ECR image storage | $0.10 per GB-month | 0.06 GB | $0.01 |
| Terraform state in S3 | $0.0245 per GB-month | a few KB | $0.00 |
| **Total** | | | **$1.24** ($1.48 with VAT) |

The world grows as players explore. Each extra GB adds $0.36 a month for storage, plus
$0.06 for its first backup. Later backups add only what changed, kept for 35 days.

## Usage-based costs

Expected to be zero or a few cents at this size.

| Resource | Price | Why it stays small |
|---|---|---|
| Internet traffic to players | $0.09 per GB | The first 100 GB a month are free |
| Traffic into AWS | free | |
| CloudWatch Logs | $0.63 per GB written, $0.0324 per GB-month stored | Two small text logs, kept for 7 days |
| Route 53 queries | $0.40 per million | A few hundred a day |
| Bot Lambda (planned) | $0.20 per million requests, $0.0000167 per GB-second | Free up to 1 million requests and 400,000 GB-seconds a month |
| Bot token in SSM Parameter Store (planned) | free (standard tier) | |
| Telegram bot (planned) | free | |

ECS itself is free; only the instance it uses is billed.

## If the server does not stop

| Case | Without VAT | With VAT |
|---|---|---|
| Runs until the watchdog's 12-hour limit | $6.04 | $7.19 |
| Runs a whole month because the watchdog never worked | $368 | $437 |

The second case needs the watchdog to be missing altogether, see
[When something fails](architecture.md#when-something-fails). No budget alert is set up
yet. One would send an email but not stop the server, and AWS cost data can be several
hours old.

## Cheaper instance types

Total per month under the same assumptions, with VAT:

| Instance | CPU | Memory | Per hour, without VAT | 10 hours | 20 hours |
|---|---|---|---|---|---|
| `m8azn.xlarge` (current) | 4 cores, up to 5 GHz | 16 GB | $0.4947 | $8.32 | $15.16 |
| `m8a.xlarge` | 4 cores, up to 4.5 GHz | 16 GB | $0.2916 | $5.56 | $9.64 |
| `m8azn.large` | 2 cores, up to 5 GHz | 8 GB | $0.2473 | $4.96 | $8.44 |

To switch, set `instance_type`, and for `m8azn.large` also lower `task_memory` to fit 8 GB.

## Updating this page

1. Look up current prices in the [AWS Pricing Calculator](https://calculator.aws/) or with
   `aws pricing get-products --region us-east-1`.
2. Replace the assumed startup time with the measured one from issue #10.
3. Compare with the real bill in the AWS console under Billing, Cost Explorer. The
   console is free; each Cost Explorer request from the command line costs $0.01.
