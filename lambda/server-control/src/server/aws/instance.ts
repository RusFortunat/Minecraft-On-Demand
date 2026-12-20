// Switching the server on and off: the ECS service, the Auto Scaling group that
// gives it an EC2 instance, and finding that instance.
import { AutoScalingClient, SetDesiredCapacityCommand } from "@aws-sdk/client-auto-scaling";
import { DescribeInstancesCommand, EC2Client } from "@aws-sdk/client-ec2";
import { DescribeServicesCommand, ECSClient, UpdateServiceCommand } from "@aws-sdk/client-ecs";
import { secondsOf } from "../../../../shared/time.ts";
import type { AwsNames } from "../../config.ts";

// Every state but terminated, so that an instance that is shutting down is found too
const INSTANCE_STATES = ["pending", "running", "shutting-down", "stopping", "stopped"];

// What ECS answers while the server stack is destroyed (terraform/server)
const CLUSTER_NOT_FOUND = "ClusterNotFoundException";

/** The server's EC2 instance. Times are in seconds since 1970. */
export interface Instance {
  launchedAt: number;
  address?: string;
}

export interface InstanceCalls {
  /** How many servers the ECS service is supposed to run: 0 or 1 */
  serviceDesired(): Promise<number>;
  setService(count: number): Promise<void>;
  setCapacity(count: number): Promise<void>;
  /** The newest instance, including one that is shutting down */
  findInstance(): Promise<Instance | undefined>;
}

export function instanceCalls(names: AwsNames): InstanceCalls {
  const ecs = new ECSClient();
  const autoscaling = new AutoScalingClient();
  const ec2 = new EC2Client();

  return {
    // Without the server stack there is no cluster, and no service: the server is off.
    async serviceDesired() {
      const request = new DescribeServicesCommand({ cluster: names.cluster, services: [names.service] });
      try {
        const { services } = await ecs.send(request);
        return services?.[0]?.desiredCount ?? 0;
      } catch (error) {
        if (isMissingCluster(error)) return 0;
        throw error;
      }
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
        .map((i) => ({ launchedAt: secondsOf(i.LaunchTime), address: i.PublicIpAddress }));
      return instances.sort((a, b) => b.launchedAt - a.launchedAt)[0];
    },
  };
}

// --- Helpers -----------------------------------------------------------------

function isMissingCluster(error: unknown): boolean {
  return error instanceof Error && error.name === CLUSTER_NOT_FOUND;
}
