// The world volume and its backups (archives in S3, made by terraform/modules/backup):
// for the alarms when backups stop, and for the MCP backups tool.
import { DescribeVolumesCommand, EC2Client } from "@aws-sdk/client-ec2";
import { ListObjectsV2Command, S3Client, type _Object } from "@aws-sdk/client-s3";
import { secondsOf } from "../../../../shared/time.ts";
import type { AwsNames } from "../../config.ts";

// Where the backup job puts an archive: world/ once its check has passed, failed/
// if it has not (the reason is in the job's log). Archives still being checked
// are not backups yet.
const Folder = { Ok: "world/", Failed: "failed/" } as const;
const Check = { Ok: "ok", Failed: "failed, see the backup job's log" } as const;
const BYTES_PER_GIB = 1024 ** 3;
const TENTHS = 10; // sizes are rounded to a tenth of a GiB

/** An archive of the world. Times in seconds since 1970. */
export interface Backup {
  /** Its key in the bucket, e.g. world/2026-12-21T10-05-00Z.tar.zst */
  id: string;
  createdAt: number;
  /** Size of the archive, to a tenth of a GiB */
  sizeGiB: number;
  /** The backup job's check of the world: "ok", or that it failed */
  check: string;
}

export interface BackupCalls {
  /** When the newest good backup was made, if there is one */
  newestBackup(): Promise<number | undefined>;
  /** Every backup of the world, good or failed */
  listBackups(): Promise<Backup[]>;
  /** When the world volume was made */
  volumeCreated(): Promise<number>;
}

export function backupCalls(names: AwsNames): BackupCalls {
  const ec2 = new EC2Client();
  const s3 = new S3Client();

  // The job keeps only a few archives in each folder: one page is all of them
  async function archives(folder: string): Promise<_Object[]> {
    const { Contents } = await s3.send(new ListObjectsV2Command({
      Bucket: names.backupBucket,
      Prefix: folder,
    }));
    return Contents ?? [];
  }

  return {
    async newestBackup() {
      const times = (await archives(Folder.Ok)).map((archive) => secondsOf(archive.LastModified));
      return times.length ? Math.max(...times) : undefined;
    },

    async listBackups() {
      const good = (await archives(Folder.Ok)).map((archive) => backupOf(archive, Check.Ok));
      const failed = (await archives(Folder.Failed)).map((archive) => backupOf(archive, Check.Failed));
      return [...good, ...failed];
    },

    async volumeCreated() {
      const { Volumes } = await ec2.send(new DescribeVolumesCommand({ VolumeIds: [names.volumeId] }));
      return secondsOf(Volumes?.[0]?.CreateTime);
    },
  };
}

// --- Helpers ---

function backupOf(archive: _Object, check: string): Backup {
  const bytes = archive.Size ?? 0;
  return {
    id: archive.Key ?? "",
    createdAt: secondsOf(archive.LastModified),
    sizeGiB: Math.round((bytes / BYTES_PER_GIB) * TENTHS) / TENTHS,
    check,
  };
}
