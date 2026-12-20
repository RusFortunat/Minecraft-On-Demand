output "function_name" {
  value = aws_lambda_function.server_control.function_name
}

output "function_arn" {
  value = aws_lambda_function.server_control.arn
}

# Where Telegram sends the commands; terraform apply registers it (telegram.tf)
output "telegram_url" {
  value = local.telegram_url
}

output "mcp_url" {
  value = local.mcp_url
}

# What the authorization server gives out tokens for (auth module): whoever has
# a role in mcp_users may sign in; the role itself is the MCP server's business.
output "mcp_resource" {
  value = {
    url   = local.mcp_url
    name  = "the Minecraft server"
    scope = "minecraft"
    users = keys(var.mcp_users)
  }
}

# The routes that AI clients call, throttled tighter than Telegram's (api module)
output "mcp_routes" {
  value = [for route in aws_apigatewayv2_route.mcp : route.route_key]
}
