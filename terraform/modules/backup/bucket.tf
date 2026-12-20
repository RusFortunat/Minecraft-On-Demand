# Where the backups are kept: one archive of the world folder per backup,
# world/<time>.tar.zst, which can be downloaded and opened anywhere. The backup
# job (user_data.sh.tftpl) uploads to checking/, and moves an archive to world/
# only after it has unpacked it again and checked the world in it; one that
# fails goes to failed/, for a look at what went wrong.
#
# Private and encrypted. No versioning: the job itself keeps the last
# backup_count good ones. Like the world volume, Terraform refuses to destroy it.

resource "aws_s3_bucket" "backups" {
  bucket = "${var.project_name}-backups-${data.aws_caller_identity.current.account_id}"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "backups" {
  bucket                  = aws_s3_bucket.backups.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# A safety net for what a job that stopped halfway leaves behind. world/ is
# managed by the job alone.
resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id

  rule {
    id     = "unfinished-uploads"
    status = "Enabled"
    filter {}

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  rule {
    id     = "unchecked-archives"
    status = "Enabled"

    filter {
      prefix = "checking/"
    }

    expiration {
      days = 7
    }
  }

  rule {
    id     = "failed-archives"
    status = "Enabled"

    filter {
      prefix = "failed/"
    }

    expiration {
      days = 30
    }
  }
}
