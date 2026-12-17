# Architecture

```
Player ──DNS lookup mc.example.com──▶ Route 53
                                         │ query log (us-east-1)
                                         ▼
                                  CloudWatch Logs
                                         │ subscription filter
                                         ▼
                                  Launcher Lambda ──▶ ECS service desired=1
                                                              │ capacity provider
                                                              ▼
                                                  Auto Scaling group 0 → 1
                                                              │
                                   ┌──────────────────────────┴───────┐
                                   │ EC2 instance (m8azn.xlarge)      │
                                   │ ECS task, host networking        │
                                   │  ├─ minecraft (itzg image) <─ EFS│
                                   │  └─ watchdog: sets DNS A record, │
                                   │     scales to 0 when idle        │
                                   └──────────────────────────────────┘
```

Query logging and the Lambda are planned (issues #8, #9).

## Why EC2

Minecraft's main loop is mostly single-threaded, so clock speed matters most.
Fargate cannot select the CPU; `m8azn.xlarge` has 4 cores that run at up to 5 GHz.

## Start and stop

- **Start:** the ECS service goes to 1. No instance can hold the task, so the
  capacity provider raises the Auto Scaling group from 0 to 1. The instance boots,
  joins the cluster and runs the task. The first connection attempt fails while this
  happens; the player reconnects once DNS points at the new instance's public IP.
- **Stop:** the watchdog sets the service and the Auto Scaling group to 0. The server
  saves the world to EFS, then the instance is terminated. If the service is stopped
  by hand, the capacity provider removes the instance about 15 minutes later.

The watchdog stops the server when:

| Condition | Default | Setting |
|---|---|---|
| Nobody is online | 10 min | `shutdown_idle_minutes` |
| The server does not come up | 15 min | `STARTUP_TIMEOUT_MINUTES` in `watchdog.sh` |
| The instance has been up too long, even with players online | 12 h | `max_runtime_hours` |

While the server is off, only storage (EFS and its backups) and small fixed items
such as the hosted zone are billed.
