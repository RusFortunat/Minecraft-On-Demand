# Who signs the tokens; resources tell their clients to sign in here
output "issuer" {
  value = local.issuer
}

# The public key that checks tokens
output "jwks_url" {
  value = local.jwks_url
}

# For the GitHub OAuth App's "Authorization callback URL" (docs/authorization.md)
output "callback_url" {
  value = "${var.api_url}/oauth/callback"
}

# Throttled tighter than Telegram's (api module)
output "routes" {
  value = [for route in aws_apigatewayv2_route.auth : route.route_key]
}
