# What the server keeps while the server stack is destroyed and rebuilt:
#
#   world.tf - EBS volume for the world data
#   main.tf  - the log group of the Minecraft server and the watchdog, which the
#              backup job and the MCP server's logs tool use too
#   ecr.tf   - Image repository for the watchdog, and the role GitHub Actions pushes with
#
# The server stack finds these by their names (modules/names).

resource "aws_cloudwatch_log_group" "minecraft" {
  name              = var.log_group_name
  retention_in_days = 7
}
