# Emails when the AWS bill gets higher than normal use explains. It is independent
# of the Telegram bot, so it also works if the bot or the server's own limits
# fail. It does not stop anything, and AWS cost data can be several hours old.
#
# Covers the whole AWS account, including tax.

resource "aws_budgets_budget" "monthly" {
  name         = "${var.project_name}-monthly"
  budget_type  = "COST"
  time_unit    = "MONTHLY"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"

  # At the budget, and again at twice the budget.
  dynamic "notification" {
    for_each = [100, 200]

    content {
      notification_type          = "ACTUAL"
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value
      threshold_type             = "PERCENTAGE"
      subscriber_email_addresses = [var.budget_email]
    }
  }
}
