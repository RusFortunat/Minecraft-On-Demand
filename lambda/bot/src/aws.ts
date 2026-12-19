// The AWS calls the bot makes. The SDK comes with the Lambda runtime, so it is
// not in the zip.
import { AutoScalingClient, SetDesiredCapacityCommand } from "@aws-sdk/client-auto-scaling";
import { DescribeInstancesCommand, DescribeSnapshotsCommand, DescribeVolumesCommand, EC2Client } from "@aws-sdk/client-ec2";
import { DescribeServicesCommand, ECSClient, UpdateServiceCommand } from "@aws-sdk/client-ecs";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { MS_PER_SECOND, type AwsNames } from "./config.ts";

// Every state but terminated, so that an instance that is shutting down is found too
const INSTANCE_STATES = ["pending", "running", "shutting-down", "stopping", "stopped"];
// Marks the bot's own emails, so that its subscription to the topic skips them (terraform/alarms.tf).
const FROM_BOT = { source: { DataType: "String", StringValue: "bot" } };
// SNS allows subjects shorter than 100 characters.
const MAX_SUBJECT_LENGTH = 99;

/** The server's EC2 instance. Times are in seconds since 1970. */
export interface Instance {
  launchedAt: number;
  address?: string;
}

export interface Aws {
  /** How many servers the ECS service is supposed to run: 0 or 1 */
  serviceDesired(): Promise<number>;
  setService(count: number): Promise<void>;
  setCapacity(count: number): Promise<void>;
  /** The newest instance, including one that is shutting down */
  findInstance(): Promise<Instance | undefined>;
  /** When the newest good backup was made, if there is one */
  newestBackup(): Promise<number | undefined>;
  /** When the world volume was made */
  volumeCreated(): Promise<number>;
  getParameter(name: string): Promise<string>;
  putParameter(name: string, value: string): Promise<void>;
  /** Email through the alarm topic */
  sendEmail(subject: string, text: string): Promise<void>;
}

export function createAws(names: AwsNames): Aws {
  const ecs = new ECSClient();
  const autoscaling = new AutoScalingClient();
  const ec2 = new EC2Client();
  const ssm = new SSMClient();
  const sns = new SNSClient();

  return {
    async serviceDesired() {
      const { services } = await ecs.send(new DescribeServicesCommand({ cluster: names.cluster, services: [names.service] }));
      return services?.[0]?.desiredCount ?? 0;
    },

    async setService(count) {
      await ecs.send(new UpdateServiceCommand({ cluster: names.cluster, service: names.service, desiredCount: count }));
    },

    async setCapacity(count) {
      await autoscaling.send(new SetDesiredCapacityCommand({ AutoScalingGroupName: names.asg, DesiredCapacity: count }));
    },

    async findInstance() {
      const { Reservations } = await ec2.send(new DescribeInstancesCommand({
        Filters: [
          { Name: "tag:aws:autoscaling:groupName", Values: [names.asg] },
          { Name: "instance-state-name", Values: INSTANCE_STATES },
        ],
      }));
      const instances = (Reservations ?? []).flatMap((r) => r.Instances ?? [])
        .map((i) => ({ launchedAt: seconds(i.LaunchTime), address: i.PublicIpAddress }));
      return instances.sort((a, b) => b.launchedAt - a.launchedAt)[0];
    },

    async newestBackup() {
      const { Snapshots } = await ec2.send(new DescribeSnapshotsCommand({
        OwnerIds: ["self"],
        Filters: [
          { Name: "tag:Backup", Values: [names.backupName] },
          { Name: "tag:Check", Values: ["ok"] },
        ],
      }));
      const times = (Snapshots ?? []).map((s) => seconds(s.StartTime));
      return times.length ? Math.max(...times) : undefined;
    },

    async volumeCreated() {
      const { Volumes } = await ec2.send(new DescribeVolumesCommand({ VolumeIds: [names.volumeId] }));
      return seconds(Volumes?.[0]?.CreateTime);
    },

    async getParameter(name) {
      const { Parameter } = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
      return Parameter?.Value ?? "";
    },

    async putParameter(name, value) {
      await ssm.send(new PutParameterCommand({ Name: name, Value: value, Overwrite: true }));
    },

    async sendEmail(subject, text) {
      await sns.send(new PublishCommand({
        TopicArn: names.alarmTopic,
        Subject: subject.slice(0, MAX_SUBJECT_LENGTH),
        Message: text,
        MessageAttributes: FROM_BOT,
      }));
    },
  };
}

// --- Helpers -----------------------------------------------------------------

/** An AWS time in seconds since 1970 */
function seconds(date: Date | undefined): number {
  return (date?.getTime() ?? 0) / MS_PER_SECOND;
}
