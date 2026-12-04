import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { FileCategory, FileRecord, UploadSessionRecord } from '../types/models.ts';
import { fileIndexAttributes, keys } from './keys.ts';

/**
 * Upload lifecycle persistence. Every state change is a single DynamoDB transaction so the file
 * record, the upload session and the quota counters can never disagree:
 *
 *   reserve:  PROFILE (+reserved, conditional on quota) + FILE(PENDING) + UPLOAD(INITIATED)
 *   finalize: FILE PENDING→AVAILABLE (+indexes) + PROFILE (reserved→used) + UPLOAD→COMPLETED
 *   release:  FILE(PENDING) deleted + PROFILE (−reserved) + UPLOAD→ABORTED/EXPIRED/FAILED
 */
export interface UploadStore {
  reserve(input: ReserveInput): Promise<'OK' | 'QUOTA_EXCEEDED'>;
  getSession(userId: string, uploadSessionId: string): Promise<UploadSessionRecord | null>;
  /**
   * Returns the AVAILABLE file; 'NOT_PENDING' if another request already changed its state;
   * 'FOLDER_GONE' if the destination folder was trashed/deleted meanwhile (nothing written).
   */
  finalize(input: FinalizeInput): Promise<FileRecord | 'NOT_PENDING' | 'FOLDER_GONE'>;
  /** Returns true if this call performed the transition (false = already released/completed). */
  release(input: ReleaseInput): Promise<boolean>;
  listStaleSessions(userId: string, nowIso: string, max: number): Promise<UploadSessionRecord[]>;
  /**
   * Released (aborted/expired/failed) single-request sessions whose upload window has closed and
   * that have not been cleaned yet: their key may hold bytes re-uploaded with a still-valid POST
   * policy after release, so it is checked and deleted once more.
   */
  listCleanupSessions(userId: string, nowIso: string, max: number): Promise<UploadSessionRecord[]>;
  markCleaned(userId: string, uploadSessionId: string, nowIso: string): Promise<void>;
}

export interface ReserveInput {
  limitBytes: number;
  file: FileRecord;
  session: UploadSessionRecord;
}

export interface FinalizeInput {
  file: FileRecord;
  session: UploadSessionRecord;
  actualSizeBytes: number;
  versionId?: string;
  nowIso: string;
}

export interface ReleaseInput {
  session: UploadSessionRecord;
  status: 'ABORTED' | 'EXPIRED' | 'FAILED';
  nowIso: string;
}

/** Profile counter attribute for each category. */
export const CATEGORY_COUNTER: Record<FileCategory, string> = {
  photo: 'photoBytes',
  video: 'videoBytes',
  document: 'documentBytes',
  other: 'otherBytes',
};

/** Completed/failed sessions are kept a week for diagnostics, then removed by TTL. */
const SESSION_RETENTION_SECONDS = 7 * 24 * 3600;

function isTxConditionFailure(err: unknown): err is { CancellationReasons?: { Code?: string }[] } {
  return (err as { name?: string })?.name === 'TransactionCanceledException';
}

function reasons(err: unknown): string[] {
  return ((err as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? []).map(
    (r) => r.Code ?? 'None',
  );
}

const SESSION_INTERNAL = new Set(['PK', 'SK', 'entity', 'ttl']);

export class DynamoUploadStore implements UploadStore {
  private readonly db: DynamoDBDocumentClient;
  private readonly table: string;

  constructor(db: DynamoDBDocumentClient, table: string) {
    this.db = db;
    this.table = table;
  }

  async reserve({ limitBytes, file, session }: ReserveInput): Promise<'OK' | 'QUOTA_EXCEEDED'> {
    const n = session.expectedSizeBytes;
    const maxAllocatedBefore = limitBytes - n;
    if (maxAllocatedBefore < 0) return 'QUOTA_EXCEEDED';
    const ttl = Math.floor(Date.parse(session.expiresAt) / 1000) + SESSION_RETENTION_SECONDS;
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.table,
                Key: keys.profile(file.userId),
                // Conditions cannot do arithmetic, so compare against limit − n computed here,
                // and pin the limit we read so a concurrent limit change cannot be bypassed.
                UpdateExpression:
                  'SET #reserved = #reserved + :n, #allocated = #allocated + :n, #updatedAt = :now',
                ConditionExpression: '#limit = :limit AND #allocated <= :max',
                ExpressionAttributeNames: {
                  '#reserved': 'storageReservedBytes',
                  '#allocated': 'allocatedBytes',
                  '#limit': 'storageLimitBytes',
                  '#updatedAt': 'updatedAt',
                },
                ExpressionAttributeValues: {
                  ':n': n,
                  ':limit': limitBytes,
                  ':max': maxAllocatedBefore,
                  ':now': session.createdAt,
                },
              },
            },
            {
              Put: {
                TableName: this.table,
                Item: { ...keys.file(file.userId, file.fileId), entity: 'FILE', ...file },
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
            {
              Put: {
                TableName: this.table,
                Item: {
                  ...keys.upload(session.userId, session.uploadSessionId),
                  entity: 'UPLOAD',
                  ...session,
                  ttl,
                },
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
          ],
        }),
      );
      return 'OK';
    } catch (err) {
      if (isTxConditionFailure(err) && reasons(err)[0] === 'ConditionalCheckFailed') {
        return 'QUOTA_EXCEEDED';
      }
      throw err;
    }
  }

  async getSession(userId: string, uploadSessionId: string): Promise<UploadSessionRecord | null> {
    const out = await this.db.send(
      new GetCommand({
        TableName: this.table,
        Key: keys.upload(userId, uploadSessionId),
        ConsistentRead: true,
      }),
    );
    if (!out.Item) return null;
    const record = Object.fromEntries(
      Object.entries(out.Item).filter(([k]) => !SESSION_INTERNAL.has(k)),
    ) as unknown as UploadSessionRecord;
    return record.userId === userId ? record : null;
  }

  async finalize(input: FinalizeInput): Promise<FileRecord | 'NOT_PENDING' | 'FOLDER_GONE'> {
    const { file, session, actualSizeBytes, versionId, nowIso } = input;
    const available: FileRecord = {
      ...file,
      sizeBytes: actualSizeBytes,
      uploadStatus: 'AVAILABLE',
      updatedAt: nowIso,
      version: file.version + 1,
      ...(versionId ? { s3VersionId: versionId } : {}),
    };
    const index = fileIndexAttributes(available);

    const names: Record<string, string> = {
      '#status': 'uploadStatus',
      '#updatedAt': 'updatedAt',
      '#version': 'version',
      '#size': 'sizeBytes',
      '#owner': 'userId',
      '#folder': 'folderId',
    };
    const values: Record<string, unknown> = {
      ':available': 'AVAILABLE',
      ':pending': 'PENDING',
      ':now': nowIso,
      ':one': 1,
      ':size': actualSizeBytes,
      ':owner': file.userId,
      ':folder': available.folderId,
    };
    const sets = [
      '#status = :available',
      '#updatedAt = :now',
      '#version = #version + :one',
      '#size = :size',
      '#folder = :folder',
    ];
    if (versionId) {
      names['#vid'] = 's3VersionId';
      values[':vid'] = versionId;
      sets.push('#vid = :vid');
    }
    Object.entries(index).forEach(([attr, value], i) => {
      names[`#ix${i}`] = attr;
      values[`:ix${i}`] = value;
      sets.push(`#ix${i} = :ix${i}`);
    });

    const reserved = session.expectedSizeBytes;
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.table,
                Key: keys.file(file.userId, file.fileId),
                UpdateExpression: `SET ${sets.join(', ')}`,
                ConditionExpression: '#status = :pending AND #owner = :owner',
                ExpressionAttributeNames: names,
                ExpressionAttributeValues: values,
              },
            },
            {
              Update: {
                TableName: this.table,
                Key: keys.profile(file.userId),
                UpdateExpression:
                  'SET #reserved = #reserved - :r, #used = #used + :a, #allocated = #allocated + :delta, #cat = #cat + :a, #updatedAt = :now',
                ConditionExpression: 'attribute_exists(PK) AND #reserved >= :r',
                ExpressionAttributeNames: {
                  '#reserved': 'storageReservedBytes',
                  '#used': 'storageUsedBytes',
                  '#allocated': 'allocatedBytes',
                  '#cat': CATEGORY_COUNTER[file.category],
                  '#updatedAt': 'updatedAt',
                },
                ExpressionAttributeValues: {
                  ':r': reserved,
                  ':a': actualSizeBytes,
                  ':delta': actualSizeBytes - reserved,
                  ':now': nowIso,
                },
              },
            },
            {
              Update: {
                TableName: this.table,
                Key: keys.upload(session.userId, session.uploadSessionId),
                UpdateExpression: 'SET #status = :completed, #completedAt = :now',
                ConditionExpression: '#status = :initiated',
                ExpressionAttributeNames: { '#status': 'status', '#completedAt': 'completedAt' },
                ExpressionAttributeValues: {
                  ':completed': 'COMPLETED',
                  ':initiated': 'INITIATED',
                  ':now': nowIso,
                },
              },
            },
            // The destination folder must still exist and not be in trash.
            ...(available.folderId === 'ROOT'
              ? []
              : [
                  {
                    ConditionCheck: {
                      TableName: this.table,
                      Key: keys.folder(file.userId, available.folderId),
                      ConditionExpression:
                        'attribute_exists(PK) AND attribute_not_exists(deletedAt)',
                    },
                  },
                ]),
          ],
        }),
      );
      return available;
    } catch (err) {
      if (isTxConditionFailure(err)) {
        const r = reasons(err);
        if (r[0] === 'ConditionalCheckFailed' || r[2] === 'ConditionalCheckFailed')
          return 'NOT_PENDING';
        if (r[3] === 'ConditionalCheckFailed') return 'FOLDER_GONE';
        if (r.includes('ConditionalCheckFailed')) return 'NOT_PENDING';
      }
      throw err;
    }
  }

  async release({ session, status, nowIso }: ReleaseInput): Promise<boolean> {
    const r = session.expectedSizeBytes;
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.table,
                Key: keys.upload(session.userId, session.uploadSessionId),
                UpdateExpression: 'SET #status = :status, #endedAt = :now',
                ConditionExpression: '#status = :initiated',
                ExpressionAttributeNames: { '#status': 'status', '#endedAt': 'endedAt' },
                ExpressionAttributeValues: {
                  ':status': status,
                  ':initiated': 'INITIATED',
                  ':now': nowIso,
                },
              },
            },
            {
              Delete: {
                TableName: this.table,
                Key: keys.file(session.userId, session.fileId),
                ConditionExpression: '#status = :pending',
                ExpressionAttributeNames: { '#status': 'uploadStatus' },
                ExpressionAttributeValues: { ':pending': 'PENDING' },
              },
            },
            {
              Update: {
                TableName: this.table,
                Key: keys.profile(session.userId),
                UpdateExpression:
                  'SET #reserved = #reserved - :r, #allocated = #allocated - :r, #updatedAt = :now',
                ConditionExpression: '#reserved >= :r',
                ExpressionAttributeNames: {
                  '#reserved': 'storageReservedBytes',
                  '#allocated': 'allocatedBytes',
                  '#updatedAt': 'updatedAt',
                },
                ExpressionAttributeValues: { ':r': r, ':now': nowIso },
              },
            },
          ],
        }),
      );
      return true;
    } catch (err) {
      if (isTxConditionFailure(err) && reasons(err).includes('ConditionalCheckFailed')) {
        return false;
      }
      throw err;
    }
  }

  async listStaleSessions(
    userId: string,
    nowIso: string,
    max: number,
  ): Promise<UploadSessionRecord[]> {
    const found: UploadSessionRecord[] = [];
    let startKey: Record<string, unknown> | undefined;
    for (let page = 0; page < 5 && found.length < max; page++) {
      const out = await this.db.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          FilterExpression: '#status = :initiated AND #expiresAt < :now',
          ExpressionAttributeNames: { '#status': 'status', '#expiresAt': 'expiresAt' },
          ExpressionAttributeValues: {
            ':pk': keys.profile(userId).PK,
            ':prefix': 'UPLOAD#',
            ':initiated': 'INITIATED',
            ':now': nowIso,
          },
          ExclusiveStartKey: startKey,
          Limit: 100,
        }),
      );
      for (const item of out.Items ?? []) {
        if (found.length >= max) break;
        const rec = Object.fromEntries(
          Object.entries(item).filter(([k]) => !SESSION_INTERNAL.has(k)),
        ) as unknown as UploadSessionRecord;
        if (rec.userId === userId) found.push(rec);
      }
      startKey = out.LastEvaluatedKey;
      if (!startKey) break;
    }
    return found;
  }

  async listCleanupSessions(userId: string, nowIso: string, max: number) {
    const found: UploadSessionRecord[] = [];
    let startKey: Record<string, unknown> | undefined;
    for (let page = 0; page < 5 && found.length < max; page++) {
      const out = await this.db.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          FilterExpression:
            '#status IN (:aborted, :expired, :failed) AND #expiresAt < :now AND attribute_not_exists(#cleanedAt) AND (attribute_not_exists(#method) OR #method = :post)',
          ExpressionAttributeNames: {
            '#status': 'status',
            '#expiresAt': 'expiresAt',
            '#cleanedAt': 'cleanedAt',
            '#method': 'method',
          },
          ExpressionAttributeValues: {
            ':pk': keys.profile(userId).PK,
            ':prefix': 'UPLOAD#',
            ':aborted': 'ABORTED',
            ':expired': 'EXPIRED',
            ':failed': 'FAILED',
            ':now': nowIso,
            ':post': 'POST',
          },
          ExclusiveStartKey: startKey,
          Limit: 100,
        }),
      );
      for (const item of out.Items ?? []) {
        if (found.length >= max) break;
        const rec = Object.fromEntries(
          Object.entries(item).filter(([k]) => !SESSION_INTERNAL.has(k)),
        ) as unknown as UploadSessionRecord;
        if (rec.userId === userId) found.push(rec);
      }
      startKey = out.LastEvaluatedKey;
      if (!startKey) break;
    }
    return found;
  }

  async markCleaned(userId: string, uploadSessionId: string, nowIso: string): Promise<void> {
    await this.db.send(
      new UpdateCommand({
        TableName: this.table,
        Key: keys.upload(userId, uploadSessionId),
        UpdateExpression: 'SET #cleanedAt = :now',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeNames: { '#cleanedAt': 'cleanedAt' },
        ExpressionAttributeValues: { ':now': nowIso },
      }),
    );
  }
}
