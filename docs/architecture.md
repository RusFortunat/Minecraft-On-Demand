# Architecture

The server is started from a Telegram group and stops by itself when nobody is
playing. While it is off there is no EC2 instance, only the saved world and a few
small fixed items. See [billing.md](billing.md) for what that costs.

> **Status:** everything is written, but not deployed yet. The first real run is the
> full test (issue #10).

![Architecture: a Telegram command reaches the server-control Lambda, which starts the EC2 instance through ECS; the watchdog reports through the bot when the server is ready, players join, and the watchdog stops it when idle](architecture.svg)

1. Someone sends `/start` in the Telegram group.
2. The server-control Lambda switches the ECS service and the Auto Scaling group on.
3. Auto Scaling launches the EC2 instance, which runs the watchdog and Minecraft.
4. The watchdog updates the DNS record in Route 53 and tells the bot when the server is ready.
5. The bot posts the server's address in both groups.
6. Players join. The world is on an EBS volume that stays when the instance is removed.
7. When nobody is online, the watchdog switches everything off again.

The details are in [Start sequence](#start-sequence) and [Stop sequence](#stop-sequence).

The bot has two more commands, which take the same path through the Lambda:

- `/stop` stops the server and removes the EC2 instance without waiting for the idle
  time. It is refused while people are playing.
- `/status` tells the group whether the server is off, starting or running, and how many
  players are online.

It also posts [alarms](#alarms) when something goes wrong.

### Telegram groups

The bot serves two groups, and answers each command in the group it came from:

- **Players' group:** only the answers to its own `/start`, `/status` and `/stop`, and
  the server being up after a start.
- **Control room:** everything. Its own answers, the players' commands with their
  answers, the server being up, why it stopped, and every alarm.

Without a control room, everything goes to the players' group.

The bot sends two kinds of messages:

- **Notifications** are normal events, such as the server being up or stopping because
  nobody is online. They arrive without a sound, except for an answer or "server is up"
  that somebody is waiting for.
- **Alarms** are abnormal events that need action: something failed, or the server costs
  money for nothing. They start with 🚨 and always ring. See [Alarms](#alarms).

## Components

| Component | What it does | Why it is there |
|---|---|---|
| Telegram groups | Every member of the players' group or the control room can start, check and stop the server | Friends already use a group, and group membership is the access control. The control room keeps alarms out of the players' chat |
| HTTP API | The project's public address: Telegram's webhook, the [MCP server](mcp.md) and the [sign-in](authorization.md); every route limited to a few requests per second | Telegram and AI clients have to reach the Lambdas |
| Server-control Lambda | The Telegram bot: carries out the commands, posts messages for the other parts, looks for failures every 5 minutes. Also the [MCP server](mcp.md), which lets AI clients of trusted people start, stop and check the server | Runs only for a moment at a time, so nothing has to stay online. The MCP server is a layer on the bot's commands, so the same rules apply |
| Auth Lambda | The [authorization server](authorization.md): signs people in with GitHub and gives AI clients tokens | Only it holds the signing key and GitHub's secret; it knows nothing of Minecraft |
| ECS service | Keeps 0 or 1 copies of the server task running | Going from 0 to 1 is the on/off switch |
| Capacity provider and Auto Scaling group | Start an instance when the task needs one; at most one | The instance exists only while it is needed |
| EC2 instance | Runs the task | Fast CPU, see [Why EC2](#why-ec2) |
| `minecraft` container | The game server. Only whitelisted accounts can join | |
| `watchdog` container | Updates DNS, counts players, stops the server | Makes sure the server does not keep running and costing money |
| EBS volume (gp3, 100 GB) | Stores the world on an SSD, see [Storage and backups](#storage-and-backups) | The instance and its own disk are deleted after every session |
| Route 53 | Maps the server's name to its current IP address | The IP address changes on every start |
| ECR | Stores the watchdog image, which GitHub Actions builds | The instance pulls `latest` on every start |
| CloudWatch Logs | Logs of both containers, kept for 7 days | Shows what happened after the instance is gone |

Everything runs in eu-central-1 except Route 53, which is a global service. The instance
and the world volume are in one availability zone, because a volume can only be used in
its own zone.

### Network access

The task uses host networking, so players connect straight to the instance's public
IP address. Only the game port (TCP 25565) is open, to everyone; there is no SSH.
Players are controlled by the whitelist, which goes by Minecraft account.

The bot's address is public too. The Lambda rejects every request without the secret that
only Telegram knows, and ignores every chat except the two groups. Only the Lambda can read the
bot token: the watchdog, the boot script and the backup job ask it to post for them.

### Why EC2

Minecraft's main loop is mostly single-threaded, so clock speed matters most.
Fargate cannot select the CPU; `m8azn.xlarge` has 4 cores that run at up to 5 GHz.

## Start sequence

1. Someone sends `/start` in the group. Telegram calls the bot's address.
2. The Lambda sets the ECS service to 1 and replies that the server is starting.
3. It also sets the Auto Scaling group to 1. The ECS capacity provider would do that by
   itself, but only after noticing that no instance can hold the task.
4. The instance boots and mounts the world volume. Only then does it join the ECS
   cluster, so Minecraft can never start without its world.
5. ECS pulls both images and starts the task. Minecraft loads the world.
6. The watchdog points the DNS record at the instance's public IP address. The
   record's lifetime is 30 seconds, so players get the new address quickly.
7. The watchdog sees the server answer, and the bot posts its address in the group. The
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
2. ECS tells Minecraft to stop. It gets up to 120 seconds to save the world.
3. The instance is held back until the task has stopped. Then it is terminated, its own
   disk is deleted, and the world volume is free for the next start.

The bot tells the control room why the server stops. `/stop` does the same, but is refused
while people are playing.

## Storage and backups

The world is on an encrypted gp3 volume, an SSD with an NVMe interface (3,000 IOPS,
125 MB/s). It is in the persistent stack (`terraform/persistent/`), which automation never
destroys, and Terraform refuses to destroy it there too. The server stack can be destroyed
and built again without touching it.

**More space:** increase `world_volume_size` (100 GB by default) and apply the persistent
stack. The server's boot script grows the file system to the new size at the next start. A
volume can never be made smaller.

**Backups:** every Monday at 10:00 UTC (`backup_schedule`) a small temporary instance:

1. Waits until the server is off, so the world is completely saved and nobody is
   interrupted.
2. Takes a snapshot of the volume and restores it to a temporary volume. The server can be
   started again right away.
3. Archives the world folder (`tar` + `zstd`) to the project's backup bucket, and deletes
   the snapshot.
4. Downloads the archive again, unpacks it and reads every chunk and player file in it.
   This checks exactly what is stored, and proves that it can be unpacked.
5. If nothing is damaged, moves it to `world/<time>.tar.zst` and keeps the newest two there
   (`backup_count`). Otherwise moves it to `failed/` and leaves the good ones alone.
6. Deletes the temporary volume and itself.

The control room gets the result either way: a silent notification when the backup is good,
an alarm when it failed. The players' group hears nothing about backups.

The bucket (`<project>-backups-<account id>`) is private and encrypted, and Terraform
refuses to destroy it, like the volume. An archive can be downloaded and opened anywhere:

```sh
aws s3 ls s3://minecraft-on-demand-backups-<account-id>/world/
aws s3 cp s3://minecraft-on-demand-backups-<account-id>/world/<time>.tar.zst - \
  | zstd -d | tar -x   # unpacks to ./data, the server's /data folder
```

The result is written to the CloudWatch log group, in a stream named `backup/<date>`. The
check finds damaged files, not unwanted changes such as a destroyed building or blocks
removed by a mod update.

**Restoring a backup** (stop the server first). It fills a new volume and keeps the old
one, so nothing is lost if you pick the wrong day. A temporary instance from the backup
job's launch template does the work: its role may read the bucket and attach a volume
named `minecraft-on-demand-world-check`.

```sh
# 1. a new empty volume, named so that the backup role may attach it
aws ec2 create-volume --region eu-central-1 --availability-zone eu-central-1a \
  --volume-type gp3 --size 100 --encrypted --query VolumeId --output text \
  --tag-specifications \
  'ResourceType=volume,Tags=[{Key=Name,Value=minecraft-on-demand-world-check}]'

# 2. fill it: put the new volume ID and the archive's name into restore.sh (below), then
aws ec2 run-instances --region eu-central-1 \
  --launch-template LaunchTemplateName=minecraft-on-demand-backup \
  --user-data file://restore.sh --query 'Instances[0].InstanceId' --output text
# the instance terminates itself when done; its result is in /var/log/cloud-init-output.log
# (EC2 console: Actions > Monitor > Get system log)

# 3. make Terraform use the new volume; the apply also gives it the world's name
cd terraform/persistent
terraform output world_volume_id   # note the old volume ID
terraform state rm module.server_storage.aws_ebs_volume.world
terraform import module.server_storage.aws_ebs_volume.world <new-volume-id>
terraform apply
terraform -chdir=../server apply
```

`restore.sh`:

```sh
#!/bin/bash
set -euo pipefail
trap 'shutdown -h now' EXIT
volume=<new-volume-id>
archive=s3://minecraft-on-demand-backups-<account-id>/world/<time>.tar.zst
export AWS_REGION=eu-central-1
dnf install -y -q zstd
token=$(curl -sf -X PUT http://169.254.169.254/latest/api/token \
  -H "X-aws-ec2-metadata-token-ttl-seconds: 300")
instance=$(curl -sf -H "X-aws-ec2-metadata-token: $token" \
  http://169.254.169.254/latest/meta-data/instance-id)
aws ec2 attach-volume --volume-id "$volume" --instance-id "$instance" --device /dev/sdf
serial=$(echo "$volume" | tr -d -)
until device=$(lsblk -dno PATH,SERIAL | awk -v s="$serial" '$2 == s { print $1 }') \
  && [ -n "$device" ]; do sleep 2; done
mkfs.xfs -q "$device"
mkdir -p /mnt/world && mount "$device" /mnt/world
aws s3 cp "$archive" - | zstd -d | tar -C /mnt/world --numeric-owner -x
umount /mnt/world
echo "restore done: $(basename "$archive")"
```

When the restored world is fine, delete the old volume in the AWS console. It is billed
until then.

## When something fails

| What fails | What happens | What limits the cost |
|---|---|---|
| Minecraft crashes | ECS restarts the task. Changes since the last autosave are lost | 12 h limit; it counts from instance boot, so restarts do not reset it |
| Minecraft never comes up | The watchdog stops the server | 15 min limit |
| The world volume cannot be attached or mounted | Minecraft is not started; the instance stops the server itself. An unexpected file system is never overwritten | It gives up after about 10 min |
| A backup fails or finds damage | The last good backups are kept | The backup instance terminates itself after 16 hours at most |
| The watchdog crashes | ECS restarts the whole task, which disconnects players | 12 h limit, once the watchdog runs again |
| An AWS call by the watchdog fails | It is logged and retried after 30 seconds | Retries until it works |
| The instance fails | The Auto Scaling group replaces it and ECS starts the task again | The limits above, counted from the new boot |
| AWS has no free `m8azn.xlarge` | The server does not start; AWS keeps trying in the volume's zone | No instance, so no instance cost |
| The bot or Telegram is down | A running server is not affected, but there are no messages or alarms. The server can be [started by hand](#start-and-stop-by-hand) | The watchdog does not depend on the bot |
| The watchdog image is missing or cannot start | The task never runs properly | 13 h limit: a timer on the instance, separate from the watchdog, stops the server |

The last case is why the watchdog image must be built before the first start (see the
[README](../README.md#watchdog-image)). The timer runs one hour after
`max_runtime_hours`, so it only acts if the watchdog did not.

### Alarms

The bot posts each alarm in the control room, with a sound. **Escalated** alarms, which
cost money for nothing or may be a break-in, also go by email through the alarm topic
(`terraform/modules/alarms`), so they reach you even when Telegram is muted or down.

Some come from the part that fails:

- The watchdog: Minecraft did not come up in time, or the server cannot be stopped.
- The boot script: the world volume could not be set up, or the 13 h limit was reached.
- The backup job: the backup failed, with the damaged files.
- The bot: a command failed, with the error, or did not finish within 12 seconds. The
  group that sent it gets a short answer. Telegram always gets HTTP 200, since any other
  code makes it send the command again.

A part that never started cannot report anything. So the Lambda itself checks every
5 minutes for:

| Alarm | When | Email |
|---|---|---|
| Start failed | The server is on, but not up after 20 minutes | |
| Stop failed | The server is off, but its instance still exists after 10 minutes. The Lambda also tries to remove it again | yes |
| Running too long | More than 14 hours, so both automatic limits have failed | yes |
| Idle | Running with nobody online for more than 1 hour, so the watchdog's idle stop has failed | yes |
| No backup | The newest good backup is more than 8 days old | |

AWS reports the rest:

| Alarm | From | Email |
|---|---|---|
| Budget exceeded | AWS Budgets, at 100 % and 200 % of `monthly_budget_usd`, through the alarm topic | yes, by AWS itself |
| Out of memory | ECS: a container was killed for lack of memory (EventBridge) | |
| Root user | CloudTrail: a sign-in or any action as the root user, at most one alarm an hour | yes |
| Failed sign-in | CloudTrail: a failed sign-in to the AWS console | |

And requests to the bot:

| Alarm | When |
|---|---|
| Wrong secret | A request to the webhook with a wrong secret, so somebody else knows its address. At most one an hour |
| Unknown chat | A message from a chat that is neither group, so somebody added the bot there. Once per chat |

Sign-ins and root activity need a CloudTrail trail (`terraform/modules/alarms/cloudtrail.tf`), which
keeps its logs in S3 for 90 days, for a few cents a month. EventBridge sees root
sign-ins and most others in us-east-1, so a rule there passes them on to the bot's
region. A sign-in through another region's console endpoint is not seen.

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
