// The authorization server's outside world: the used-tokens table, its secrets in
// SSM, notifications, and fetch for GitHub and client documents. The SDK comes
// with the Lambda runtime, so it is not in the zip.
//
// Notifications for the owner, e.g. that somebody was turned away: the
// authorization server cannot post anywhere itself, so it hands the text to another
// Lambda (server control, which posts it silently in the control room).
import { ConditionalCheckFailedException, DynamoDBClient, PutItemCommand } from "@aws-sdk/client-dynamodb";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import type { Fetch } from "../../shared/http.ts";
import type { AuthConfig } from "./config.ts";
import type { AuthServices } from "./context.ts";

export function createAuthServices(config: AuthConfig): AuthServices {
  const dynamodb = new DynamoDBClient();
  const ssm = new SSMClient();
  // Each secret is read once per Lambda instance.
  const secrets = new Map<string, Promise<string>>();

  async function readSecret(name: string): Promise<string> {
    const { Parameter } = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    if (!Parameter?.Value) throw new Error(`${name} is empty`);
    return Parameter.Value;
  }

  return {
    async useOnce(id, expires) {
      try {
        await dynamodb.send(new PutItemCommand({
          TableName: config.tokensTable,
          Item: { id: { S: id }, expires: { N: String(Math.ceil(expires)) } },
          ConditionExpression: "attribute_not_exists(id)",
        }));
        return true;
      } catch (error) {
        if (error instanceof ConditionalCheckFailedException) return false;
        throw error;
      }
    },

    notify: createNotifier(config.notifyFunction),

    secret(name) {
      if (!secrets.has(name)) {
        const read = readSecret(name);
        read.catch(() => secrets.delete(name)); // try again next time
        secrets.set(name, read);
      }
      return secrets.get(name)!;
    },

    fetch: fetch as unknown as Fetch,
  };
}

// --- Helpers -----------------------------------------------------------------

function createNotifier(functionName: string): (text: string) => Promise<void> {
  const lambda = new LambdaClient();

  // Fire and forget: a notification that fails must not fail the sign-in.
  return async function notify(text) {
    try {
      await lambda.send(new InvokeCommand({
        FunctionName: functionName, InvocationType: "Event", Payload: Buffer.from(JSON.stringify({ notify: text })),
      }));
    } catch (error) {
      console.log(`could not hand on a notification: ${error}`);
    }
  };
}
