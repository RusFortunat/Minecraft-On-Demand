#!/bin/bash
# Restores a backup onto a new, empty volume: user data for a temporary instance from
# the backup job's launch template. Fill in the two values, run it as described
# under "Restoring a backup" in docs/architecture.md, and don't commit the values.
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
