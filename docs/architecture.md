# Architecture

The server is started from a Telegram group and stops by itself when nobody is
playing. While it is off there is no EC2 instance, only the saved world and a few
small fixed items. See [billing.md](billing.md) for what that costs.

> **Status:** the Telegram bot and its messages are planned (issues #9 and #23).
> Everything else is written in Terraform but not deployed yet. Until the bot
> exists, the server is [started by hand](#start-and-stop-by-hand).

![Architecture: a Telegram command reaches the bot Lambda, which starts the EC2 instance through ECS; the watchdog announces the server, players join, and the watchdog stops it when idle](architecture.svg)

1. Someone sends `/start` in the Telegram group.
2. The bot Lambda switches the ECS service on.
3. Auto Scaling launches the EC2 instance, which runs the watchdog and Minecraft.
4. The watchdog updates the DNS record in Route 53 and tells the group when the server is up.
5. Players join. The world is loaded from EFS and saved back to it.
6. When nobody is online, the watchdog switches everything off again.

The details are in [Start sequence](#start-sequence) and [Stop sequence](#stop-sequence).

The bot has two more commands, which take the same path through the Lambda:

- `/stop` stops the server and removes the EC2 instance without waiting for the idle
  time. It is refused while people are playing.
- `/status` tells the group whether the server is off, starting or running.

## Components

| Component | What it does | Why it is there |
|---|---|---|
| Telegram group | Every member can start, check and stop the server | Friends already use it, and group membership is the access control |
| Bot Lambda | Checks that a command comes from Telegram and from the right group, then starts or stops the server | Runs only when a command arrives, so nothing has to stay online |
| ECS service | Keeps 0 or 1 copies of the server task running | Going from 0 to 1 is the on/off switch |
| Capacity provider and Auto Scaling group | Start an instance when the task needs one; at most one | The instance exists only while it is needed |
| EC2 instance | Runs the task | Fast CPU, see [Why EC2](#why-ec2) |
| `minecraft` container | The game server. Only whitelisted accounts can join | |
| `watchdog` container | Updates DNS, counts players, stops the server | Makes sure the server does not keep running and costing money |
| EFS | Stores the world, with daily backups kept for 35 days | The instance and its disk are deleted after every session |
| Route 53 | Maps the server's name to its current IP address | The IP address changes on every start |
| ECR | Stores the watchdog image | The instance pulls it on every start |
| CloudWatch Logs | Logs of both containers, kept for 7 days | Shows what happened after the instance is gone |

Everything runs in eu-central-1 except Route 53, which is a global service.

### Network access

The task uses host networking, so players connect straight to the instance's public
IP address. Only the game port (TCP 25565) is open, to everyone; there is no SSH.
Players are controlled by the whitelist, which goes by Minecraft account. EFS
accepts connections only from the instance, encrypted.

### Why EC2

Minecraft's main loop is mostly single-threaded, so clock speed matters most.
Fargate cannot select the CPU; `m8azn.xlarge` has 4 cores that run at up to 5 GHz.

## Start sequence

1. Someone sends `/start` in the group. Telegram calls the Lambda's URL.
2. The Lambda sets the ECS service to 1 and replies that the server is starting.
3. No instance can hold the task, so the capacity provider raises the Auto Scaling
   group from 0 to 1.
4. The instance boots, joins the ECS cluster, pulls both images and starts the task.
5. The watchdog points the DNS record at the instance's public IP address. The
   record's lifetime is 30 seconds, so players get the new address quickly.
6. Minecraft loads the world from EFS.
7. The watchdog sees the server answer and posts "Server is up" in the group. The
   idle countdown starts now, so a slow start does not use up the time to join.

How long this takes is measured in the full test (issue #10).

## Stop sequence

The watchdog checks the server every 30 seconds and stops it when:

| Condition | Default | Setting |
|---|---|---|
| Nobody is online | 10 min | `shutdown_idle_minutes` |
| The server does not come up | 15 min | `STARTUP_TIMEOUT_MINUTES` in `watchdog.sh` |
| The instance has been up too long, even with players online | 12 h | `max_runtime_hours` |

1. The watchdog sets the ECS service and the Auto Scaling group to 0.
2. ECS tells Minecraft to stop. It gets up to 120 seconds to save the world to EFS.
3. The instance is held back until the task has stopped, then it is terminated and
   its disk is deleted.

`/stop` does the same, but is refused while people are playing.

## When something fails

| What fails | What happens | What limits the cost |
|---|---|---|
| Minecraft crashes | ECS restarts the task. Changes since the last autosave are lost | 12 h limit; it counts from instance boot, so restarts do not reset it |
| Minecraft never comes up | The watchdog stops the server | 15 min limit |
| The watchdog crashes | ECS restarts the whole task, which disconnects players | 12 h limit, once the watchdog runs again |
| An AWS call by the watchdog fails | It is logged and retried after 30 seconds | Retries until it works |
| The instance fails | The Auto Scaling group replaces it and ECS starts the task again | The limits above, counted from the new boot |
| AWS has no free `m8azn.xlarge` | The server does not start; AWS keeps trying in two zones | No instance, so no instance cost |
| The bot or Telegram is down | A running server is not affected | The watchdog does not depend on the bot |
| The watchdog image is missing or cannot start | The task never runs properly and **nothing stops the instance** | **Nothing automatic.** Stop it by hand |

The last case is why the watchdog image must be pushed before the first start (see the
[README](../README.md#watchdog-image)). A budget alert would also catch it.

## Start and stop by hand

```sh
# start
aws ecs update-service --region eu-central-1 \
  --cluster minecraft-on-demand --service minecraft --desired-count 1

# stop: the world is saved, then the instance is removed
aws ecs update-service --region eu-central-1 \
  --cluster minecraft-on-demand --service minecraft --desired-count 0
aws autoscaling set-desired-capacity --region eu-central-1 \
  --auto-scaling-group-name minecraft-on-demand --desired-capacity 0
```
