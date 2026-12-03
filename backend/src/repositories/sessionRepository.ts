import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { SessionRecord } from '../types/models.ts';
import { keys } from './keys.ts';

/**
 * Server-side sessions. Items are keyed by SHA-256(sessionId); the raw session id exists only in
 * the user's HttpOnly cookie. No Cognito tokens are stored.
 */
export interface SessionStore {
  create(sessionIdHash: string, record: SessionRecord): Promise<void>;
  get(sessionIdHash: string): Promise<SessionRecord | null>;
  touch(sessionIdHash: string, lastSeenAt: number): Promise<void>;
  delete(sessionIdHash: string): Promise<void>;
}

/** DynamoDB TTL deletes items lazily (up to ~48 h late); expiry is always re-checked in code. */
const TTL_GRACE_SECONDS = 24 * 3600;

export class DynamoSessionStore implements SessionStore {
  private readonly db: DynamoDBDocumentClient;
  private readonly table: string;

  constructor(db: DynamoDBDocumentClient, table: string) {
    this.db = db;
    this.table = table;
  }

  async create(sessionIdHash: string, record: SessionRecord): Promise<void> {
    await this.db.send(
      new PutCommand({
        TableName: this.table,
        Item: {
          ...keys.session(sessionIdHash),
          entity: 'SESSION',
          ...record,
          ttl: Math.ceil(record.absoluteExpiresAt / 1000) + TTL_GRACE_SECONDS,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
  }

  async get(sessionIdHash: string): Promise<SessionRecord | null> {
    const out = await this.db.send(
      new GetCommand({
        TableName: this.table,
        Key: keys.session(sessionIdHash),
        ConsistentRead: true,
      }),
    );
    const item = out.Item;
    if (!item) return null;
    return {
      userId: String(item.userId),
      email: typeof item.email === 'string' ? item.email : null,
      createdAt: Number(item.createdAt),
      lastSeenAt: Number(item.lastSeenAt),
      absoluteExpiresAt: Number(item.absoluteExpiresAt),
    };
  }

  async touch(sessionIdHash: string, lastSeenAt: number): Promise<void> {
    await this.db.send(
      new UpdateCommand({
        TableName: this.table,
        Key: keys.session(sessionIdHash),
        UpdateExpression: 'SET lastSeenAt = :t',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeValues: { ':t': lastSeenAt },
      }),
    );
  }

  async delete(sessionIdHash: string): Promise<void> {
    await this.db.send(
      new DeleteCommand({ TableName: this.table, Key: keys.session(sessionIdHash) }),
    );
  }
}
