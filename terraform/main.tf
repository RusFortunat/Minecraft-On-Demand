# As resources get written, they go into these files, one per concern:
#
#   network.tf - VPC, public subnet, security group (TCP 25565)
#   ebs.tf     - EBS volume for the world data
#   backup.tf  - Weekly checked snapshots of that volume (scripts in backup/)
#   ec2.tf     - Launch template, Auto Scaling group (0-1 instances), ECS capacity provider
#                (boot script that mounts the world volume: user_data.sh.tftpl)
#   ecs.tf     - ECS cluster, task definition (minecraft + watchdog), service (desired_count = 0)
#   ecr.tf     - Image repository for the watchdog
#   dns.tf     - Hosted zone lookup and server hostname (the watchdog sets the A record)
#   lambda.tf  - Telegram bot: Lambda, its public HTTP API and its regular check
#   budget.tf  - Email alert for unusually high costs
#   iam.tf     - Roles/policies for the instance, the task, the backup job and the bot
