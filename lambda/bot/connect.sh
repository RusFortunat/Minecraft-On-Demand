#!/usr/bin/env bash
# Tells Telegram to send the group's commands to the bot Lambda. Run it after the
# first `terraform apply`, and again if the bot's URL or token changes.
# The token must already be in AWS, see "Telegram bot" in the README.
set -euo pipefail
cd "$(dirname "$0")/../../terraform"

url=$(terraform output -raw bot_url)
token_param=$(terraform output -raw bot_token_parameter)
secret_param=$(terraform output -raw bot_secret_parameter)
region=$(terraform output -raw aws_region)

token=$(aws ssm get-parameter --region "$region" --name "$token_param" \
  --with-decryption --query Parameter.Value --output text)

# Telegram sends this secret with every request; the Lambda rejects the rest.
secret=$(openssl rand -hex 32)

# Both values go through standard input, so they don't show up in the process list.
aws ssm put-parameter --region "$region" --cli-input-json file:///dev/stdin > /dev/null <<EOF
{"Name": "$secret_param", "Type": "SecureString", "Value": "$secret", "Overwrite": true}
EOF

curl -sS --fail-with-body --config - <<EOF
url = "https://api.telegram.org/bot$token/setWebhook"
data-urlencode = "url=$url"
data-urlencode = "secret_token=$secret"
data-urlencode = "allowed_updates=[\"message\"]"
data-urlencode = "drop_pending_updates=true"
EOF
echo
