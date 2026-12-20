#!/usr/bin/env bash
# Sidecar that runs next to the Minecraft container in the same ECS task.
#   1. On start, points the server's DNS A record at this instance's public IP.
#   2. Polls the player count and stops the server when
#      - nobody has been online for SHUTDOWN_IDLE_MINUTES, or
#      - it has not come up within STARTUP_TIMEOUT_MINUTES, or
#      - the instance is up for MAX_RUNTIME_HOURS, even with players online.
#   3. Tells the Telegram group when the server is up and why it stops.
# Failed AWS calls are logged and retried at the next poll.
set -euo pipefail

: "${AWS_REGION:?}" "${ECS_CLUSTER:?}" "${ECS_SERVICE:?}" "${ASG_NAME:?}"
: "${HOSTED_ZONE_ID:?}" "${SERVER_HOSTNAME:?}"

IDLE_LIMIT=$((${SHUTDOWN_IDLE_MINUTES:-10} * 60))
STARTUP_LIMIT=$((${STARTUP_TIMEOUT_MINUTES:-15} * 60))
RUNTIME_LIMIT=$((${MAX_RUNTIME_HOURS:-12} * 3600))
POLL_SECONDS=30
DNS_TTL=30
IMDS=http://169.254.169.254/latest

log() { echo "watchdog: $*"; }
now() { date +%s; }
# Seconds since the instance booted. Unlike the task's own age, this keeps
# counting if the task crashes and restarts.
instance_uptime() { cut -d. -f1 /proc/uptime; }

# Prints the instance's public IP, from the instance metadata service (IMDSv2).
public_ip() {
  local token
  token=$(curl -sf -m 5 -X PUT "$IMDS/api/token" \
    -H "X-aws-ec2-metadata-token-ttl-seconds: 60") || return 1
  curl -sf -m 5 -H "X-aws-ec2-metadata-token: $token" "$IMDS/meta-data/public-ipv4"
}

update_dns() {
  local ip
  ip=$(public_ip) || { log "could not read the public IP"; return 1; }
  aws route53 change-resource-record-sets \
    --hosted-zone-id "$HOSTED_ZONE_ID" \
    --change-batch "{\"Changes\":[{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{
      \"Name\":\"$SERVER_HOSTNAME\",\"Type\":\"A\",\"TTL\":$DNS_TTL,
      \"ResourceRecords\":[{\"Value\":\"$ip\"}]}}]}" \
    --output text >/dev/null || { log "DNS update failed"; return 1; }
  log "$SERVER_HOSTNAME now points at $ip"
}

# Prints the number of players online; fails if the server doesn't answer.
player_count() {
  local count
  count=$(mc-monitor status --host localhost --timeout 5s --show-player-count 2>/dev/null) || return 1
  [[ $count =~ ^[0-9]+$ ]] || return 1
  echo "$count"
}

# Asks the Telegram bot (lambda/server-control) to post something. A failure is only logged:
# it must never get in the way of stopping the server. The payload must be JSON,
# so texts must not contain quotes.
tell_bot() {
  [[ -n ${BOT_FUNCTION:-} ]] || return 0
  timeout 10 aws lambda invoke --region "$AWS_REGION" --function-name "$BOT_FUNCTION" \
    --invocation-type Event --cli-binary-format raw-in-base64-out \
    --payload "$1" /dev/null >/dev/null || log "could not reach the bot"
}

# post_once <notify|alarm> <text>: posts a notification or an alarm in the control
# room, but the same one only once.
last_post=
post_once() {
  [[ "$1 $2" != "$last_post" ]] || return 0
  last_post="$1 $2"
  tell_bot "{\"$1\": \"$2\"}"
}

# stop_server <reason for the log> <notify|alarm> <reason for the control room>
stop_server() {
  log "stopping the server: $1"
  # ECS stops this container too, so ignore SIGTERM until both calls are done.
  trap '' TERM
  if aws ecs update-service --region "$AWS_REGION" --cluster "$ECS_CLUSTER" \
    --service "$ECS_SERVICE" --desired-count 0 --output text >/dev/null; then
    # Remove the instance now instead of waiting ~15 min for the capacity
    # provider. Managed draining lets the world save before it terminates.
    aws autoscaling set-desired-capacity --region "$AWS_REGION" \
      --auto-scaling-group-name "$ASG_NAME" --desired-capacity 0 ||
      log "could not scale in the instance; the capacity provider will do it"
    post_once "$2" "$3"
  else
    log "could not stop the ECS service; will retry"
    post_once alarm "the watchdog cannot stop the server, so it keeps costing money. It tries again every $POLL_SECONDS seconds."
  fi
  trap 'exit 0' TERM
}

# As PID 1, bash ignores SIGTERM unless it is trapped. Sleeping in the
# background lets the trap run at once.
trap 'exit 0' TERM
pause() { sleep "$POLL_SECONDS" & wait $!; }

started=$(now)
last_active=$started
dns_done=false
ready=false
last_count=

while true; do
  if ! $dns_done && update_dns; then
    dns_done=true
  fi

  if count=$(player_count); then
    if ! $ready; then
      ready=true
      last_active=$(now)
      log "server is up after $((last_active - started))s"
      tell_bot '{"event": "up"}'
    fi
    if [[ $count != "$last_count" ]]; then
      log "players online: $count"
      last_count=$count
    fi
    if ((count > 0)); then
      last_active=$(now)
    fi
  fi

  t=$(now)
  if (($(instance_uptime) >= RUNTIME_LIMIT)); then
    stop_server "maximum runtime reached" notify \
      "Stopping the server: it has been running for $((RUNTIME_LIMIT / 3600)) hours, which is the limit. Send /start to play on."
  elif $ready && ((t - last_active >= IDLE_LIMIT)); then
    stop_server "no players for $(((t - last_active) / 60)) min" notify \
      "Stopping the server: nobody has been online for $((IDLE_LIMIT / 60)) minutes."
  elif ! $ready && ((t - started >= STARTUP_LIMIT)); then
    stop_server "it did not start within $((STARTUP_LIMIT / 60)) min" alarm \
      "Minecraft did not come up within $((STARTUP_LIMIT / 60)) minutes. Stopping the server."
  fi

  pause
done
