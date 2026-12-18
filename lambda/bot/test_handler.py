"""Tests for the bot, without AWS or Telegram. Run: python3 lambda/bot/test_handler.py"""
import io
import json
import os
import sys
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest import mock

os.environ.update(
    ECS_CLUSTER="c", ECS_SERVICE="s", ASG_NAME="a", TELEGRAM_GROUP_ID="-100", TOKEN_PARAM="token",
    SECRET_PARAM="secret", STATE_PARAM="state", SERVER_ADDRESS="mc.example.com", VOLUME_ID="vol",
    BACKUP_NAME="world", MAX_RUNTIME_HOURS="12",
)
sys.modules["boto3"] = mock.MagicMock()  # AWS is replaced by the class below
import handler as bot  # noqa: E402

NOW = datetime(2026, 12, 21, 12, tzinfo=timezone.utc)


class FakeAws:
    def __init__(self):
        self.desired, self.capacity, self.instance_age = 0, 0, None
        self.backup_age, self.volume_age = timedelta(days=1), timedelta(days=100)
        self.parameters = {"token": "T", "secret": "S", "state": "{}"}

    def describe_services(self, **_):
        return {"services": [{"desiredCount": self.desired}]}

    def update_service(self, desiredCount, **_):
        self.desired = desiredCount

    def set_desired_capacity(self, DesiredCapacity, **_):
        self.capacity = DesiredCapacity

    def describe_instances(self, **_):
        if self.instance_age is None:
            return {"Reservations": []}
        return {"Reservations": [{"Instances": [
            {"LaunchTime": self.now - self.instance_age, "PublicIpAddress": "192.0.2.1"}]}]}

    def describe_snapshots(self, **_):
        return {"Snapshots": [{"StartTime": self.now - self.backup_age}] if self.backup_age else []}

    def describe_volumes(self, **_):
        return {"Volumes": [{"CreateTime": self.now - self.volume_age}]}

    def get_parameter(self, Name, **_):
        return {"Parameter": {"Value": self.parameters[Name]}}

    def put_parameter(self, Name, Value, **_):
        self.parameters[Name] = Value


class BotTest(unittest.TestCase):
    def setUp(self):
        self.aws = FakeAws()
        self.sent, self.delivered, self.players = [], True, None
        self.at(NOW)
        bot.ecs = bot.autoscaling = bot.ec2 = bot.ssm = self.aws
        for target, replacement in {
            "post": lambda text: self.sent.append(text) or self.delivered,
            "count_players": lambda instance: self.players if instance else None,
            "time": SimpleNamespace(time=lambda: self.aws.now.timestamp()),
            "print": lambda *_: None,
        }.items():
            patch = mock.patch.object(bot, target, replacement, create=True)
            patch.start()
            self.addCleanup(patch.stop)

    def at(self, time):
        self.aws.now = time

    def later(self, **delta):
        self.at(self.aws.now + timedelta(**delta))

    def send(self, text, chat=-100, secret="S", age=0):
        self.sent.clear()
        message = {"chat": {"id": chat}, "text": text, "date": self.aws.now.timestamp() - age}
        result = bot.handler({
            "requestContext": {}, "headers": {"x-telegram-bot-api-secret-token": secret},
            "body": json.dumps({"message": message}),
        }, None)
        return result["statusCode"], " ".join(self.sent)

    def check(self):
        self.sent.clear()
        bot.handler({"check": True}, None)
        return " ".join(self.sent)

    def running(self, players=0):
        self.send("/start")
        self.aws.instance_age, self.players = timedelta(minutes=5), players
        bot.handler({"event": "up"}, None)

    # Who may use the bot

    def test_wrong_secret_is_rejected(self):
        self.assertEqual(self.send("/start", secret="x"), (403, ""))
        self.assertEqual(self.send("/start", secret=""), (403, ""))
        self.assertEqual(self.aws.desired, 0)

    def test_other_chats_old_commands_and_chatter_are_ignored(self):
        self.assertEqual(self.send("/start", chat=5), (200, ""))
        self.assertEqual(self.send("/start", age=3600), (200, ""))
        self.assertEqual(self.send("hello"), (200, ""))
        self.assertEqual(self.send(""), (200, ""))
        self.assertEqual(self.aws.desired, 0)

    def test_web_request_cannot_imitate_internal_calls(self):
        result = bot.handler({"requestContext": {}, "headers": {}, "notify": "hi", "event": "up"}, None)
        self.assertEqual((result["statusCode"], self.sent), (403, []))

    # Commands

    def test_start(self):
        self.assertIn("Starting", self.send("/start@my_bot")[1])
        self.assertEqual((self.aws.desired, self.aws.capacity), (1, 1))
        self.later(minutes=3)
        self.assertIn("starting, since 3 min", self.send("/start")[1])

    def test_status(self):
        self.assertIn("is off", self.send("/status")[1])
        self.running(players=2)
        self.assertIn("Players online: 2", self.send("/status")[1])
        self.players = None
        self.assertIn("does not answer", self.send("/status")[1])

    def test_stop(self):
        self.running(players=1)
        self.assertIn("1 player is online", self.send("/stop")[1])
        self.players = None
        self.assertIn("can't tell", self.send("/stop")[1])
        self.assertEqual(self.aws.desired, 1)
        self.players = 0
        self.assertIn("Stopping", self.send("/stop")[1])
        self.assertEqual((self.aws.desired, self.aws.capacity), (0, 0))
        self.assertIn("shutting down", self.send("/stop")[1])

    def test_stop_while_starting(self):
        self.send("/start")
        self.assertIn("Stopping", self.send("/stop")[1])

    def test_aws_error_is_reported(self):
        with mock.patch.object(self.aws, "update_service", side_effect=RuntimeError):
            self.assertIn("went wrong", self.send("/start")[1])

    # Alarms

    def test_no_alarm_in_normal_use(self):
        self.assertEqual(self.check(), "")
        self.running()
        for _ in range(100):
            self.later(minutes=5)
            self.assertEqual(self.check(), "")
        self.send("/stop")
        self.later(minutes=3)
        self.assertEqual(self.check(), "")
        self.aws.instance_age = None
        self.later(hours=5)
        self.assertEqual(self.check(), "")

    def test_start_alarm_is_sent_once(self):
        self.send("/start")
        self.later(minutes=15)
        self.assertEqual(self.check(), "")
        self.later(minutes=10)
        self.assertIn("none is free", self.check())
        self.later(minutes=5)
        self.assertEqual(self.check(), "")
        self.send("/stop"), self.check(), self.send("/start")
        self.later(minutes=21)
        self.assertIn("not up", self.check())

    def test_undelivered_alarm_is_sent_again(self):
        self.send("/start")
        self.later(minutes=21)
        self.delivered = False
        self.check()
        self.delivered = True
        self.assertIn("not up", self.check())
        self.assertEqual(self.check(), "")

    def test_stop_alarm_also_retries(self):
        self.running()
        self.aws.desired = 0  # stopped by the watchdog, but the instance stays
        self.assertEqual(self.check(), "")
        self.aws.capacity = 1
        self.later(minutes=11)
        self.assertIn("costs money", self.check())
        self.assertEqual(self.aws.capacity, 0)

    def test_server_started_by_hand_is_noticed(self):
        self.check()
        self.aws.desired = 1
        self.check()
        self.later(minutes=21)
        self.assertIn("not up", self.check())

    def test_runtime_alarm(self):
        self.running(players=3)
        self.aws.instance_age = timedelta(hours=15)
        self.assertIn("more than 14 hours", self.check())

    def test_backup_alarm(self):
        self.aws.backup_age = timedelta(days=9)
        self.assertIn("no good backup", self.check())
        self.assertEqual(self.check(), "")
        self.aws.backup_age = timedelta(hours=1)
        self.assertEqual(self.check(), "")
        self.aws.backup_age, self.aws.volume_age = None, timedelta(days=2)
        self.assertEqual(self.check(), "")  # new setup, the first backup is still to come

    # Connecting Telegram, done by terraform apply

    def register(self, answer):
        """Register the webhook while Telegram gives this answer; return the request."""
        requests = []

        def urlopen(request, **_):
            requests.append(request)
            if isinstance(answer, Exception):
                raise answer
            return io.BytesIO(json.dumps(answer).encode())

        with mock.patch.object(bot.urllib.request, "urlopen", urlopen):
            bot.handler({"register_webhook": "https://api.example.com/telegram"}, None)
        return requests[0]

    def test_webhook_is_registered_with_the_secret(self):
        request = self.register({"ok": True})
        self.assertEqual(request.full_url, "https://api.telegram.org/botT/setWebhook")
        body = json.loads(request.data)
        self.assertEqual((body["url"], body["secret_token"]), ("https://api.example.com/telegram", "S"))

    def test_refused_webhook_fails_the_apply(self):
        with self.assertRaisesRegex(RuntimeError, "Unauthorized"):
            self.register({"ok": False, "description": "Unauthorized"})
        wrong_token = urllib.error.HTTPError(
            "https://api.telegram.org/botT/setWebhook", 401, "Unauthorized", {},
            io.BytesIO(b'{"ok": false, "description": "Unauthorized"}'))
        with self.assertRaisesRegex(RuntimeError, "refused the webhook: Unauthorized"):
            self.register(wrong_token)
        with self.assertRaisesRegex(RuntimeError, "could not be reached: OSError") as raised:
            self.register(OSError("https://api.telegram.org/botT/setWebhook timed out"))
        self.assertNotIn("botT", str(raised.exception))

    def test_web_request_cannot_register_a_webhook(self):
        result = bot.handler({"requestContext": {}, "headers": {}, "register_webhook": "https://evil"}, None)
        self.assertEqual(result["statusCode"], 403)


if __name__ == "__main__":
    unittest.main()
