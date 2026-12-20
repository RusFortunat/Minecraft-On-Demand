// What the bot keeps and sends through AWS: its SSM parameters (the Telegram token,
// the webhook secret, its state) and alarm emails through the SNS topic.
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import type { AwsNames } from "../../config.ts";

// Marks the bot's own emails, so that its subscription to the topic skips them
// (terraform/modules/alarms).
const FROM_BOT = { source: { DataType: "String", StringValue: "bot" } };
// SNS allows subjects shorter than 100 characters.
const MAX_SUBJECT_LENGTH = 99;

export interface BotCalls {
  getParameter(name: string): Promise<string>;
  putParameter(name: string, value: string): Promise<void>;
  /** Email through the alarm topic */
  sendEmail(subject: string, text: string): Promise<void>;
}

export function botCalls(names: AwsNames): BotCalls {
  const ssm = new SSMClient();
  const sns = new SNSClient();

  return {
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
