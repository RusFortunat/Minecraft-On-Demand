// The world volume and its backups (EBS snapshots, made by terraform/modules/backup):
// for the alarms when backups stop, and for the MCP backups tool.
import { DescribeSnapshotsCommand, DescribeVolumesCommand, EC2Client } from "@aws-sdk/client-ec2";
import { secondsOf } from "../../../../shared/time.ts";
import type { AwsNames } from "../../config.ts";

// The backup job's tags on each snapshot: Backup names the world, Check is "ok"
// or what was wrong
const BackupTag = { Backup: "Backup", Check: "Check" } as const;
const CHECK_OK = "ok";

/** A snapshot of the world. Times in seconds since 1970. */
export interface Backup {
  id: string;
  createdAt: number;
  sizeGiB: number;
  /** The backup job's check of the world: "ok", or what was wrong */
  check: string;
}

export interface BackupCalls {
  /** When the newest good backup was made, if there is one */
  newestBackup(): Promise<number | undefined>;
  /** Every backup of the world, checked or not */
  listBackups(): Promise<Backup[]>;
  /** When the world volume was made */
  volumeCreated(): Promise<number>;
}

export function backupCalls(names: AwsNames): BackupCalls {
  const ec2 = new EC2Client();

  return {
    async newestBackup() {
      const { Snapshots } = await ec2.send(new DescribeSnapshotsCommand({
        OwnerIds: ["self"],
        Filters: [
          { Name: `tag:${BackupTag.Backup}`, Values: [names.backupName] },
          { Name: `tag:${BackupTag.Check}`, Values: [CHECK_OK] },
        ],
      }));
      const times = (Snapshots ?? []).map((s) => secondsOf(s.StartTime));
      return times.length ? Math.max(...times) : undefined;
    },

    async listBackups() {
      const { Snapshots } = await ec2.send(new DescribeSnapshotsCommand({
        OwnerIds: ["self"], Filters: [{ Name: `tag:${BackupTag.Backup}`, Values: [names.backupName] }],
      }));
      return (Snapshots ?? []).map((s) => ({
        id: s.SnapshotId ?? "",
        createdAt: secondsOf(s.StartTime),
        sizeGiB: s.VolumeSize ?? 0,
        check: s.Tags?.find((t) => t.Key === BackupTag.Check)?.Value ?? "not checked",
      }));
    },

    async volumeCreated() {
      const { Volumes } = await ec2.send(new DescribeVolumesCommand({ VolumeIds: [names.volumeId] }));
      return secondsOf(Volumes?.[0]?.CreateTime);
    },
  };
}
