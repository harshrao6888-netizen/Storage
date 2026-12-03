import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  type CreateTableCommandInput,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { parse } from 'yaml';

/**
 * A throwaway table on DynamoDB Local, defined from the CloudFormation template so the template
 * and the code cannot silently diverge.
 */
export function createLocalTable() {
  const raw = new DynamoDBClient({ endpoint: process.env.DYNAMODB_ENDPOINT, region: 'us-east-1' });
  const db = DynamoDBDocumentClient.from(raw, { marshallOptions: { removeUndefinedValues: true } });
  const name = `PersonalDrive-test-${randomUUID().slice(0, 8)}`;

  const yaml = readFileSync(
    new URL('../../../infrastructure/cloudformation/personal-drive.yaml', import.meta.url),
    'utf8',
  );
  const doc = parse(yaml, {
    customTags: [
      { tag: '!Sub', resolve: (v: string) => v },
      { tag: '!If', collection: 'seq', resolve: () => false },
      { tag: '!Ref', resolve: (v: string) => v },
      { tag: '!GetAtt', resolve: (v: string) => v },
      { tag: '!Equals', collection: 'seq', resolve: () => false },
      { tag: '!Not', collection: 'seq', resolve: () => false },
    ],
    logLevel: 'error',
  });
  const p = doc.Resources.MetadataTable.Properties;
  const input: CreateTableCommandInput = {
    TableName: name,
    BillingMode: p.BillingMode,
    AttributeDefinitions: p.AttributeDefinitions,
    KeySchema: p.KeySchema,
    GlobalSecondaryIndexes: p.GlobalSecondaryIndexes,
  };

  return {
    raw,
    db,
    name,
    create: () => raw.send(new CreateTableCommand(input)),
    destroy: async () => {
      await raw.send(new DeleteTableCommand({ TableName: name })).catch(() => undefined);
      raw.destroy();
    },
  };
}
