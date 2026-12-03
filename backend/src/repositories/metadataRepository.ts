import { GetCommand, QueryCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { FileCategory, FileRecord, FolderRecord } from '../types/models.ts';
import { isValidFileId } from '../utils/s3Keys.ts';
import { INDEX_ATTRIBUTES, keys } from './keys.ts';

/**
 * Owner-scoped reads for files and folders. Every method takes the authenticated userId; a
 * request-supplied id is only ever used as the sort-key suffix inside that user's partition.
 * Malformed ids return null (→ 404) without touching DynamoDB.
 *
 * Mutations (create / rename / move / trash / restore) land with their services in Phases 3–4
 * using the transactional patterns in docs/DATABASE_DESIGN.md.
 */
export interface FileListQuery {
  sort: 'name' | 'date' | 'size';
  order: 'asc' | 'desc';
  /** When set, lists the category index (date order only). */
  category?: FileCategory;
  /** Parent folder for non-category listings (ROOT_FOLDER_ID or a folder UUID). */
  folderId: string;
  limit: number;
}

export interface FileListPage {
  items: FileRecord[];
  /** DynamoDB LastEvaluatedKey; callers must seal it before handing it to clients. */
  lastKey?: Record<string, unknown>;
}

export interface MetadataStore {
  getFile(userId: string, fileId: string): Promise<FileRecord | null>;
  getFolder(userId: string, folderId: string): Promise<FolderRecord | null>;
  /** Lists AVAILABLE, non-trashed files using the sparse indexes (never a scan). */
  listFiles(
    userId: string,
    query: FileListQuery,
    startKey?: Record<string, unknown>,
  ): Promise<FileListPage>;
}

const INTERNAL_ATTRIBUTES = new Set(['PK', 'SK', 'entity', 'ttl', ...INDEX_ATTRIBUTES]);

function stripInternal<T>(item: Record<string, unknown>): T {
  return Object.fromEntries(Object.entries(item).filter(([k]) => !INTERNAL_ATTRIBUTES.has(k))) as T;
}

export class DynamoMetadataStore implements MetadataStore {
  private readonly db: DynamoDBDocumentClient;
  private readonly table: string;

  constructor(db: DynamoDBDocumentClient, table: string) {
    this.db = db;
    this.table = table;
  }

  async getFile(userId: string, fileId: string): Promise<FileRecord | null> {
    if (!isValidFileId(fileId)) return null;
    const out = await this.db.send(
      new GetCommand({
        TableName: this.table,
        Key: keys.file(userId, fileId),
        ConsistentRead: true,
      }),
    );
    if (!out.Item) return null;
    const record = stripInternal<FileRecord>(out.Item);
    // Defence in depth: the partition already guarantees this.
    return record.userId === userId ? record : null;
  }

  async getFolder(userId: string, folderId: string): Promise<FolderRecord | null> {
    if (!isValidFileId(folderId)) return null;
    const out = await this.db.send(
      new GetCommand({
        TableName: this.table,
        Key: keys.folder(userId, folderId),
        ConsistentRead: true,
      }),
    );
    if (!out.Item) return null;
    const record = stripInternal<FolderRecord>(out.Item);
    return record.userId === userId ? record : null;
  }

  async listFiles(
    userId: string,
    query: FileListQuery,
    startKey?: Record<string, unknown>,
  ): Promise<FileListPage> {
    const u = keys.profile(userId).PK; // validates userId; "USER#{userId}"
    const base = {
      TableName: this.table,
      Limit: query.limit,
      ScanIndexForward: query.order === 'asc',
      ExclusiveStartKey: startKey,
    };
    let command: QueryCommand;
    if (query.category) {
      command = new QueryCommand({
        ...base,
        IndexName: 'GSI4',
        KeyConditionExpression: 'GSI4PK = :pk',
        ExpressionAttributeValues: { ':pk': `${u}#CAT#${query.category}` },
      });
    } else if (query.sort === 'size') {
      command = new QueryCommand({
        ...base,
        IndexName: 'GSI3',
        KeyConditionExpression: 'GSI3PK = :pk',
        ExpressionAttributeValues: { ':pk': `${u}#PARENT#${query.folderId}` },
      });
    } else {
      const n = query.sort === 'name' ? 1 : 2;
      command = new QueryCommand({
        ...base,
        IndexName: `GSI${n}`,
        // "F#" restricts the shared parent index to files (folders use "D#").
        KeyConditionExpression: `GSI${n}PK = :pk AND begins_with(GSI${n}SK, :files)`,
        ExpressionAttributeValues: { ':pk': `${u}#PARENT#${query.folderId}`, ':files': 'F#' },
      });
    }
    const out = await this.db.send(command);
    const items = (out.Items ?? [])
      .map((i) => stripInternal<FileRecord>(i))
      .filter((f) => f.userId === userId && f.uploadStatus === 'AVAILABLE' && !f.deletedAt);
    return { items, lastKey: out.LastEvaluatedKey };
  }
}
