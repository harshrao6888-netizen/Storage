import { GetCommand, PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { UserProfile } from '../types/models.ts';
import { keys } from './keys.ts';

export interface UserStore {
  /** Creates the profile if it does not exist (idempotent). Returns the stored profile. */
  ensureProfile(userId: string, email: string | null, limitBytes: number): Promise<UserProfile>;
  getProfile(userId: string): Promise<UserProfile | null>;
}

export function newProfile(
  userId: string,
  email: string | null,
  limitBytes: number,
  now: string,
): UserProfile {
  return {
    userId,
    email,
    storageLimitBytes: limitBytes,
    storageUsedBytes: 0,
    storageReservedBytes: 0,
    allocatedBytes: 0,
    photoBytes: 0,
    videoBytes: 0,
    documentBytes: 0,
    otherBytes: 0,
    trashBytes: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function isConditionalFailure(err: unknown): boolean {
  return (err as { name?: string })?.name === 'ConditionalCheckFailedException';
}

export class DynamoUserStore implements UserStore {
  private readonly db: DynamoDBDocumentClient;
  private readonly table: string;

  constructor(db: DynamoDBDocumentClient, table: string) {
    this.db = db;
    this.table = table;
  }

  async ensureProfile(
    userId: string,
    email: string | null,
    limitBytes: number,
  ): Promise<UserProfile> {
    const profile = newProfile(userId, email, limitBytes, new Date().toISOString());
    try {
      await this.db.send(
        new PutCommand({
          TableName: this.table,
          Item: { ...keys.profile(userId), entity: 'PROFILE', ...profile },
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
      return profile;
    } catch (err) {
      if (!isConditionalFailure(err)) throw err;
      const existing = await this.getProfile(userId);
      if (!existing) throw err;
      return existing;
    }
  }

  async getProfile(userId: string): Promise<UserProfile | null> {
    const out = await this.db.send(
      new GetCommand({ TableName: this.table, Key: keys.profile(userId), ConsistentRead: true }),
    );
    if (!out.Item) return null;
    // Strip internal key attributes before returning the domain object.
    const { PK: _pk, SK: _sk, entity: _entity, ...rest } = out.Item;
    return rest as UserProfile;
  }
}
