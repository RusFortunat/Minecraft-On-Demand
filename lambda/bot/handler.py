"""Telegram bot that starts, stops and watches the Minecraft server.

The Lambda is called in four ways:
  - by Telegram, through the HTTP API, for every command in the group
  - by the watchdog, the boot script and the backup job, which ask it to post a
    message: {"notify": "text"}, or {"event": "up"} when the server is ready
  - by a schedule every few minutes: {"check": true}, to find failures that
    nobody else can report, such as an instance that never started
  - by `terraform apply`: {"register_webhook": "<its URL>"}, to tell Telegram
    where to send the commands

Only this function can read the bot token.
"""
import base64
import hmac
import json
import os
import socket
import struct
import time
import urllib.error
import urllib.request

import boto3

CLUSTER = os.environ["ECS_CLUSTER"]
SERVICE = os.environ["ECS_SERVICE"]
ASG = os.environ["ASG_NAME"]
GROUP_ID = os.environ["TELEGRAM_GROUP_ID"]  # empty until the bot is set up
TOKEN_PARAM = os.environ["TOKEN_PARAM"]
SECRET_PARAM = os.environ["SECRET_PARAM"]
STATE_PARAM = os.environ["STATE_PARAM"]
SERVER_ADDRESS = os.environ["SERVER_ADDRESS"]
VOLUME_ID = os.environ["VOLUME_ID"]
BACKUP_NAME = os.environ["BACKUP_NAME"]
MAX_RUNTIME_HOURS = int(os.environ["MAX_RUNTIME_HOURS"])

MINUTE, HOUR, DAY = 60, 3600, 86400
# Later than the watchdog's own 15 minutes after boot, so that it can report
# first; this alarm is for when there is no watchdog.
START_LIMIT = 20 * MINUTE
STOP_LIMIT = 10 * MINUTE
# The watchdog stops at the maximum, the instance itself an hour later.
RUNTIME_LIMIT = (MAX_RUNTIME_HOURS + 2) * HOUR
BACKUP_LIMIT = 8 * DAY
# Telegram redelivers commands it could not deliver; don't act on old ones.
COMMAND_MAX_AGE = 5 * MINUTE

ecs = boto3.client("ecs")
autoscaling = boto3.client("autoscaling")
ec2 = boto3.client("ec2")
ssm = boto3.client("ssm")


# --- Telegram ----------------------------------------------------------------

def parameter(name):
    return ssm.get_parameter(Name=name, WithDecryption=True)["Parameter"]["Value"]


def post(text):
    """Post a message in the group. Return whether it was delivered."""
    print(f"message: {text}")
    if not GROUP_ID:
        print("not sent: no Telegram group is configured")
        return False
    try:
        request = urllib.request.Request(
            f"https://api.telegram.org/bot{parameter(TOKEN_PARAM)}/sendMessage",
            data=json.dumps({"chat_id": GROUP_ID, "text": text}).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=8) as response:
            return response.status == 200
    except Exception as error:  # the type only: the text could contain the token
        print(f"not sent: {type(error).__name__}")
        return False


def register_webhook(url):
    """Tell Telegram to send the group's commands to this URL, with the secret.

    Called by `terraform apply`, which fails if this raises.
    """
    request = urllib.request.Request(
        f"https://api.telegram.org/bot{parameter(TOKEN_PARAM)}/setWebhook",
        data=json.dumps({
            "url": url,
            "secret_token": parameter(SECRET_PARAM),
            "allowed_updates": ["message"],
            "drop_pending_updates": True,
        }).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            answer = json.load(response)
    except urllib.error.HTTPError as error:  # e.g. a wrong token; Telegram says why
        try:
            answer = json.load(error)
        except ValueError:
            answer = {"description": f"HTTP {error.code}"}
    except Exception as error:  # the type only: the text could contain the token
        raise RuntimeError(f"Telegram could not be reached: {type(error).__name__}") from None
    if not answer.get("ok"):
        raise RuntimeError(f"Telegram refused the webhook: {answer.get('description')}")
    print(f"webhook registered: {url}")
    return {"registered": url}


# --- The server --------------------------------------------------------------

def is_on():
    """Whether the server is supposed to run."""
    service = ecs.describe_services(cluster=CLUSTER, services=[SERVICE])["services"][0]
    return service["desiredCount"] > 0


def find_instance():
    """The server's EC2 instance, or None. Includes one that is shutting down."""
    reservations = ec2.describe_instances(Filters=[
        {"Name": "tag:aws:autoscaling:groupName", "Values": [ASG]},
        {"Name": "instance-state-name", "Values": ["pending", "running", "shutting-down", "stopping", "stopped"]},
    ])["Reservations"]
    instances = [i for r in reservations for i in r["Instances"]]
    return max(instances, key=lambda i: i["LaunchTime"], default=None)


def set_server(on):
    ecs.update_service(cluster=CLUSTER, service=SERVICE, desiredCount=1 if on else 0)
    # ECS would start and remove the instance by itself, but takes longer.
    autoscaling.set_desired_capacity(AutoScalingGroupName=ASG, DesiredCapacity=1 if on else 0)


def varint(value):
    value &= 0xFFFFFFFF
    out = b""
    while value > 0x7F:
        out += bytes([value & 0x7F | 0x80])
        value >>= 7
    return out + bytes([value])


def read_varint(stream):
    value = 0
    for shift in range(0, 35, 7):
        byte = stream.read(1)
        if not byte:
            raise EOFError("connection closed")
        value |= (byte[0] & 0x7F) << shift
        if not byte[0] & 0x80:
            return value
    raise ValueError("number too long")


def count_players(instance, port=25565):
    """Ask Minecraft how many players are online; None if it does not answer.

    This is the request the game sends for its server list.
    """
    host = (instance or {}).get("PublicIpAddress")
    if not host:
        return None
    try:
        with socket.create_connection((host, port), timeout=4) as connection:
            name = host.encode()
            hello = b"\x00" + varint(-1) + varint(len(name)) + name + struct.pack(">H", port) + varint(1)
            connection.sendall(varint(len(hello)) + hello + b"\x01\x00")
            with connection.makefile("rb") as stream:
                read_varint(stream)  # packet length
                read_varint(stream)  # packet type
                status = json.loads(stream.read(read_varint(stream)))
        return int(status["players"]["online"])
    except (OSError, ValueError, KeyError, TypeError, EOFError) as error:
        print(f"no answer from the server: {error!r}")
        return None


# --- Memory between calls ----------------------------------------------------
# started_at, stopped_at: when the server was switched on or off
# up:                     whether it has answered since it was switched on
# alarms:                 alarms already sent, so that each is sent only once

def load_state():
    return json.loads(parameter(STATE_PARAM))


def save_state(state):
    ssm.put_parameter(Name=STATE_PARAM, Value=json.dumps(state), Overwrite=True)


def switched_on(state, now):
    state.update(started_at=now, up=False)
    state.pop("stopped_at", None)


def switched_off(state, now):
    state.update(stopped_at=now, up=False)
    state.pop("started_at", None)


# --- Commands ----------------------------------------------------------------

def command_start(state, now):
    if is_on():
        return command_status(state, now)
    set_server(True)
    switched_on(state, now)
    return "Starting the server. This takes a few minutes, I'll post here when it is ready."


def command_stop(state, now):
    if not is_on():
        return command_status(state, now)
    players = count_players(find_instance())
    if players:
        return f"Not stopping: {players} {'player is' if players == 1 else 'players are'} online."
    if players is None and state.get("up"):
        return (
            "Not stopping: the server does not answer, so I can't tell if somebody is playing. "
            "If it has crashed, it stops by itself in about 10 minutes."
        )
    set_server(False)
    switched_off(state, now)
    return "Stopping the server. The world is being saved."


def command_status(state, now):
    instance = find_instance()
    if not is_on():
        return "The server is shutting down." if instance else "The server is off. Send /start to start it."
    players = count_players(instance)
    if players is not None:
        return f"The server is running at {SERVER_ADDRESS}. Players online: {players}."
    if state.get("up"):
        return "The server is on, but does not answer right now."
    minutes = int((now - state.get("started_at", now)) / MINUTE)
    return f"The server is starting, since {minutes} min."


COMMANDS = {"/start": command_start, "/stop": command_stop, "/status": command_status}


def on_telegram(request):
    """Handle a request from the internet. Trust nothing before the checks."""
    secret = request.get("headers", {}).get("x-telegram-bot-api-secret-token", "")
    if not hmac.compare_digest(secret.encode(), parameter(SECRET_PARAM).encode()):
        return {"statusCode": 403}

    # From here on always answer 200, or Telegram sends the command again.
    done = {"statusCode": 200}
    body = request.get("body") or "{}"
    if request.get("isBase64Encoded"):
        body = base64.b64decode(body)
    message = json.loads(body).get("message") or {}
    chat = str(message.get("chat", {}).get("id"))
    if not GROUP_ID or chat != GROUP_ID:
        print(f"ignored a message from chat {chat}")
        return done

    words = (message.get("text") or "").split()
    command = COMMANDS.get(words[0].split("@")[0].lower()) if words else None
    now = time.time()
    if not command or now - message.get("date", 0) > COMMAND_MAX_AGE:
        return done

    try:
        state = load_state()
        before = json.dumps(state)
        answer = command(state, now)
        if json.dumps(state) != before:
            save_state(state)
    except Exception as error:
        print(f"{words[0]} failed: {error!r}")
        answer = "Something went wrong, the details are in the AWS logs. /status shows the current state."
    post(answer)
    return done


# --- Regular check -----------------------------------------------------------

def newest_backup():
    """Time of the newest good backup, or of the volume if there is none yet."""
    snapshots = ec2.describe_snapshots(OwnerIds=["self"], Filters=[
        {"Name": "tag:Backup", "Values": [BACKUP_NAME]},
        {"Name": "tag:Check", "Values": ["ok"]},
    ])["Snapshots"]
    if snapshots:
        return max(s["StartTime"] for s in snapshots).timestamp()
    return ec2.describe_volumes(VolumeIds=[VOLUME_ID])["Volumes"][0]["CreateTime"].timestamp()


def check(now):
    state = load_state()
    before = json.dumps(state)
    on, instance = is_on(), find_instance()

    # The server can also be switched on or off by hand or by the watchdog.
    if on and "started_at" not in state:
        switched_on(state, now)
    elif not on and "stopped_at" not in state:
        switched_off(state, now)
    if on and not state.get("up"):
        state["up"] = count_players(instance) is not None

    start_late = on and not state["up"] and now - state["started_at"] > START_LIMIT
    stop_late = not on and instance is not None and now - state["stopped_at"] > STOP_LIMIT
    if stop_late:
        autoscaling.set_desired_capacity(AutoScalingGroupName=ASG, DesiredCapacity=0)
    runs_too_long = on and instance is not None and now - instance["LaunchTime"].timestamp() > RUNTIME_LIMIT

    alarms = {
        "start": start_late and (
            f"ALARM: the server is still not up after {START_LIMIT // MINUTE} minutes. "
            + ("Its instance is running, but Minecraft does not answer." if instance else
               "AWS has not started an instance, maybe because none is free. It keeps trying.")
            + " Send /stop to give up."
        ),
        "stop": stop_late and (
            f"ALARM: the server was stopped more than {STOP_LIMIT // MINUTE} minutes ago, but its instance "
            "still exists and costs money. I'm trying to remove it again; please check the AWS console."
        ),
        "runtime": runs_too_long and (
            f"ALARM: the server has been running for more than {RUNTIME_LIMIT // HOUR} hours, "
            "so the automatic stop has failed. Send /stop when nobody is playing."
        ),
        "backup": now - newest_backup() > BACKUP_LIMIT and (
            f"ALARM: there has been no good backup of the world for more than {BACKUP_LIMIT // DAY} days."
        ),
    }
    sent = state.get("alarms", [])
    # An alarm that could not be delivered is tried again at the next check.
    state["alarms"] = [name for name, text in alarms.items() if text and (name in sent or post(text))]

    if json.dumps(state) != before:
        save_state(state)


# --- Entry point -------------------------------------------------------------

def handler(event, context):
    # Requests from the internet always arrive wrapped by the HTTP API, so they
    # cannot pretend to be one of the internal calls below.
    if "requestContext" in event:
        return on_telegram(event)
    if event.get("register_webhook"):
        return register_webhook(event["register_webhook"])
    if event.get("check"):
        check(time.time())
    elif event.get("event") == "up":
        post(f"The server is up: {SERVER_ADDRESS}")
        state = load_state()
        state["up"] = True
        state.setdefault("started_at", time.time())
        state.pop("stopped_at", None)
        save_state(state)
    elif event.get("notify"):
        post(str(event["notify"])[:1000])
    return None
