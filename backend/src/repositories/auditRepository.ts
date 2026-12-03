import { randomUUID } from 'node:crypto';
import { PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { AuditEvent } from '../types/models.ts';
import { keys } from './keys.ts';

export type AuditInput = Omit<AuditEvent, 'eventId' | 'timestamp'>;

/** Append-only audit trail. Records ids and outcomes only: no names, IPs, or tokens. */
export interface AuditLog {
  record(event: AuditInput): Promise<void>;
}

const RETENTION_SECONDS = 365 * 24 * 3600;

export class DynamoAuditLog implements AuditLog {
  private readonly db: DynamoDBDocumentClient;
  private readonly table: string;

  constructor(db: DynamoDBDocumentClient, table: string) {
    this.db = db;
    this.table = table;
  }

  async record(event: AuditInput): Promise<void> {
    const timestamp = new Date().toISOString();
    const eventId = randomUUID();
    await this.db.send(
      new PutCommand({
        TableName: this.table,
        Item: {
          ...keys.audit(event.userId, timestamp, eventId),
          entity: 'AUDIT',
          eventId,
          timestamp,
          userId: event.userId,
          action: event.action,
          resourceId: event.resourceId,
          result: event.result,
          ttl: Math.floor(Date.now() / 1000) + RETENTION_SECONDS,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
  }
}
