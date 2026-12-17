# Persistent storage for the Minecraft world. The EC2 instance and its own disk
# are deleted after every session; this volume stays. The instance attaches and
# mounts it at boot (user_data.sh.tftpl). Backups are in backup.tf.

resource "aws_ebs_volume" "world" {
  availability_zone = var.availability_zone
  size              = var.world_volume_size
  type              = "gp3"
  encrypted         = true

  tags = {
    Name = local.backup_name
  }

  # The world lives here; don't let a destroy delete it by accident.
  lifecycle {
    prevent_destroy = true
  }
}

locals {
  # Name of the volume, and the Backup tag on its snapshots.
  backup_name = "${var.project_name}-world"
}
