import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  type DynamoDBDocumentClient,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';
import type { FileCategory, FileRecord, FolderRecord } from '../types/models.ts';
import { isValidFileId } from '../utils/s3Keys.ts';
import { fileIndexAttributes, folderIndexAttributes, INDEX_ATTRIBUTES, keys } from './keys.ts';
import { CATEGORY_COUNTER } from './uploadRepository.ts';

/**
 * Owner-scoped metadata access. Every method takes the authenticated userId; request-supplied
 * ids are only ever used as sort-key suffixes inside that user's partition. Malformed ids return
 * null (→ 404) without touching DynamoDB.
 *
 * Writes are optimistic: an item is rewritten in full (so sparse index attributes are always
 * recomputed, never stale) conditional on the version the caller read. Quota counters that
 * change with the write are updated in the same transaction.
 */

export interface FileListQuery {
  sort: 'name' | 'date' | 'size';
  order: 'asc' | 'desc';
  /** When set, lists the category index (date order only). */
  category?: FileCategory;
  /** Parent folder for non-category listings (ROOT_FOLDER_ID or a folder UUID). */
  folderId: string;
  limit: number;
  /** Inclusive YYYY-MM-DD bounds on createdAt (date-ordered listings only). */
  from?: string;
  to?: string;
}

export interface Page<T> {
  items: T[];
  /** DynamoDB LastEvaluatedKey; callers must seal it before handing it to clients. */
  lastKey?: Record<string, unknown>;
}

export type FileListPage = Page<FileRecord>;

export type DriveItem =
  { kind: 'file'; file: FileRecord } | { kind: 'folder'; folder: FolderRecord };

/** Counter changes applied atomically with an item write. */
export interface ProfileDelta {
  usedBytes?: number;
  trashBytes?: number;
  category?: { category: FileCategory; bytes: number };
}

export type WriteResult = 'OK' | 'CONFLICT';

/**
 * Transactional precondition on a folder: it must exist, not be in trash and (when `version` is
 * given) be unchanged since it was read. Used so a write can never land inside a folder that was
 * trashed/deleted/moved concurrently (e.g. uploads finishing into a deleted folder, or two
 * opposite folder moves creating a cycle).
 */
export interface FolderGuard {
  folderId: string;
  version?: number;
}

type StartKey = Record<string, unknown> | undefined;

export interface MetadataStore {
  getFile(userId: string, fileId: string): Promise<FileRecord | null>;
  getFolder(userId: string, folderId: string): Promise<FolderRecord | null>;
  /** Lists AVAILABLE, non-trashed files using the sparse indexes (never a scan). */
  listFiles(userId: string, query: FileListQuery, startKey?: StartKey): Promise<FileListPage>;
  createFolder(folder: FolderRecord, guards?: FolderGuard[]): Promise<WriteResult>;
  saveFile(
    next: FileRecord,
    expectedVersion: number,
    delta?: ProfileDelta,
    guards?: FolderGuard[],
  ): Promise<WriteResult>;
  saveFolder(
    next: FolderRecord,
    expectedVersion: number,
    guards?: FolderGuard[],
  ): Promise<WriteResult>;
  deleteFile(file: FileRecord, delta?: ProfileDelta): Promise<WriteResult>;
  deleteFolder(folder: FolderRecord): Promise<WriteResult>;
  /** Non-trashed child folders (and files when includeFiles) of a parent. */
  listChildren(
    userId: string,
    parentId: string,
    opts: ChildListOptions,
    startKey?: StartKey,
  ): Promise<Page<DriveItem>>;
  /** Trash group: top-level entries (group undefined) or items trashed with folder `group`. */
  listTrash(
    userId: string,
    group: string | undefined,
    limit: number,
    startKey?: StartKey,
  ): Promise<Page<DriveItem>>;
  listRecent(userId: string, limit: number, startKey?: StartKey): Promise<FileListPage>;
  listStarred(userId: string, limit: number, startKey?: StartKey): Promise<FileListPage>;
  /** Case-insensitive substring search over names (one user's name index; never a table scan). */
  search(
    userId: string,
    q: string,
    category: FileCategory | undefined,
    limit: number,
    startKey?: StartKey,
  ): Promise<Page<DriveItem>>;
}

export interface ChildListOptions {
  includeFiles: boolean;
  sort: 'name' | 'date';
  order: 'asc' | 'desc';
  limit: number;
}

const INTERNAL_ATTRIBUTES = new Set(['PK', 'SK', 'entity', 'ttl', ...INDEX_ATTRIBUTES]);

function stripInternal<T>(item: Record<string, unknown>): T {
  return Object.fromEntries(Object.entries(item).filter(([k]) => !INTERNAL_ATTRIBUTES.has(k))) as T;
}

function toDriveItem(item: Record<string, unknown>, userId: string): DriveItem | null {
  if (item.userId !== userId) return null;
  const sk = String(item.SK ?? '');
  if (sk.startsWith('FILE#')) return { kind: 'file', file: stripInternal<FileRecord>(item) };
  if (sk.startsWith('FOLDER#')) {
    return { kind: 'folder', folder: stripInternal<FolderRecord>(item) };
  }
  return null;
}

function isConflict(err: unknown): boolean {
  const name = (err as { name?: string })?.name;
  return name === 'TransactionCanceledException' || name === 'ConditionalCheckFailedException';
}

/** Maps a ProfileDelta to an Update on the profile item (or null when nothing changes). */
function profileUpdate(
  table: string,
  userId: string,
  delta: ProfileDelta | undefined,
  nowIso: string,
) {
  if (!delta) return null;
  const sets: string[] = [];
  const names: Record<string, string> = { '#updatedAt': 'updatedAt' };
  const values: Record<string, unknown> = { ':now': nowIso };
  const add = (attr: string, alias: string, bytes: number | undefined) => {
    if (!bytes) return;
    names[`#${alias}`] = attr;
    values[`:${alias}`] = bytes;
    sets.push(`#${alias} = #${alias} + :${alias}`);
  };
  add('storageUsedBytes', 'used', delta.usedBytes);
  // allocated = used + reserved, so it moves with used.
  add('allocatedBytes', 'alloc', delta.usedBytes);
  add('trashBytes', 'trash', delta.trashBytes);
  if (delta.category) add(CATEGORY_COUNTER[delta.category.category], 'cat', delta.category.bytes);
  if (sets.length === 0) return null;
  sets.push('#updatedAt = :now');
  return {
    Update: {
      TableName: table,
      Key: keys.profile(userId),
      UpdateExpression: `SET ${sets.join(', ')}`,
      ConditionExpression: 'attribute_exists(PK)',
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    },
  };
}

const DATE_LOW = (d: string) => `${d}T00:00:00.000Z`;
const DATE_HIGH = (d: string) => `${d}T23:59:59.999Z#￿`;
function guardItems(table: string, userId: string, guards: FolderGuard[] = []) {
  return guards
    .filter((g) => g.folderId !== 'ROOT')
    .map((g) => ({
      ConditionCheck: {
        TableName: table,
        Key: keys.folder(userId, g.folderId),
        ConditionExpression:
          g.version === undefined
            ? 'attribute_exists(PK) AND attribute_not_exists(deletedAt)'
            : 'attribute_exists(PK) AND attribute_not_exists(deletedAt) AND #version = :v',
        ...(g.version === undefined
          ? {}
          : {
              ExpressionAttributeNames: { '#version': 'version' },
              ExpressionAttributeValues: { ':v': g.version },
            }),
      },
    }));
}

const VERSION_CONDITION = {
  ConditionExpression: 'attribute_exists(PK) AND #version = :expected AND #owner = :owner',
  ExpressionAttributeNames: { '#version': 'version', '#owner': 'userId' },
};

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
    startKey?: StartKey,
  ): Promise<FileListPage> {
    const u = keys.profile(userId).PK; // validates userId; "USER#{userId}"
    const base = {
      TableName: this.table,
      Limit: query.limit,
      ScanIndexForward: query.order === 'asc',
      ExclusiveStartKey: startKey,
    };
    const range = query.from && query.to ? { lo: query.from, hi: query.to } : undefined;
    let input: QueryCommandInput;
    if (query.category) {
      input = {
        ...base,
        IndexName: 'GSI4',
        KeyConditionExpression: range
          ? 'GSI4PK = :pk AND GSI4SK BETWEEN :lo AND :hi'
          : 'GSI4PK = :pk',
        ExpressionAttributeValues: {
          ':pk': `${u}#CAT#${query.category}`,
          ...(range ? { ':lo': DATE_LOW(range.lo), ':hi': DATE_HIGH(range.hi) } : {}),
        },
      };
    } else if (query.sort === 'size') {
      input = {
        ...base,
        IndexName: 'GSI3',
        KeyConditionExpression: 'GSI3PK = :pk',
        ExpressionAttributeValues: { ':pk': `${u}#PARENT#${query.folderId}` },
      };
    } else if (query.sort === 'date' && range) {
      input = {
        ...base,
        IndexName: 'GSI2',
        KeyConditionExpression: 'GSI2PK = :pk AND GSI2SK BETWEEN :lo AND :hi',
        ExpressionAttributeValues: {
          ':pk': `${u}#PARENT#${query.folderId}`,
          ':lo': `F#${DATE_LOW(range.lo)}`,
          ':hi': `F#${DATE_HIGH(range.hi)}`,
        },
      };
    } else {
      const n = query.sort === 'name' ? 1 : 2;
      input = {
        ...base,
        IndexName: `GSI${n}`,
        // "F#" restricts the shared parent index to files (folders use "D#").
        KeyConditionExpression: `GSI${n}PK = :pk AND begins_with(GSI${n}SK, :files)`,
        ExpressionAttributeValues: { ':pk': `${u}#PARENT#${query.folderId}`, ':files': 'F#' },
      };
    }
    const out = await this.db.send(new QueryCommand(input));
    const items = (out.Items ?? [])
      .map((i) => stripInternal<FileRecord>(i))
      .filter((f) => f.userId === userId && f.uploadStatus === 'AVAILABLE' && !f.deletedAt);
    return { items, lastKey: out.LastEvaluatedKey };
  }

  async createFolder(folder: FolderRecord, guards?: FolderGuard[]): Promise<WriteResult> {
    const put = {
      Put: {
        TableName: this.table,
        Item: {
          ...keys.folder(folder.userId, folder.folderId),
          entity: 'FOLDER',
          ...folder,
          ...folderIndexAttributes(folder),
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    };
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [put, ...guardItems(this.table, folder.userId, guards)],
        }),
      );
      return 'OK';
    } catch (err) {
      if (isConflict(err)) return 'CONFLICT';
      throw err;
    }
  }

  async saveFile(
    next: FileRecord,
    expectedVersion: number,
    delta?: ProfileDelta,
    guards?: FolderGuard[],
  ) {
    const put = {
      Put: {
        TableName: this.table,
        Item: {
          ...keys.file(next.userId, next.fileId),
          entity: 'FILE',
          ...next,
          ...fileIndexAttributes(next),
        },
        ...VERSION_CONDITION,
        ExpressionAttributeValues: { ':expected': expectedVersion, ':owner': next.userId },
      },
    };
    const profile = profileUpdate(this.table, next.userId, delta, next.updatedAt);
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            put,
            ...(profile ? [profile] : []),
            ...guardItems(this.table, next.userId, guards),
          ],
        }),
      );
      return 'OK' as const;
    } catch (err) {
      if (isConflict(err)) return 'CONFLICT' as const;
      throw err;
    }
  }

  async saveFolder(next: FolderRecord, expectedVersion: number, guards?: FolderGuard[]) {
    const put = {
      Put: {
        TableName: this.table,
        Item: {
          ...keys.folder(next.userId, next.folderId),
          entity: 'FOLDER',
          ...next,
          ...folderIndexAttributes(next),
        },
        ...VERSION_CONDITION,
        ExpressionAttributeValues: { ':expected': expectedVersion, ':owner': next.userId },
      },
    };
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [put, ...guardItems(this.table, next.userId, guards)],
        }),
      );
      return 'OK' as const;
    } catch (err) {
      if (isConflict(err)) return 'CONFLICT' as const;
      throw err;
    }
  }

  async deleteFile(file: FileRecord, delta?: ProfileDelta) {
    const del = {
      Delete: {
        TableName: this.table,
        Key: keys.file(file.userId, file.fileId),
        ...VERSION_CONDITION,
        ExpressionAttributeValues: { ':expected': file.version, ':owner': file.userId },
      },
    };
    const profile = profileUpdate(this.table, file.userId, delta, new Date().toISOString());
    try {
      await this.db.send(
        new TransactWriteCommand({ TransactItems: profile ? [del, profile] : [del] }),
      );
      return 'OK' as const;
    } catch (err) {
      if (isConflict(err)) return 'CONFLICT' as const;
      throw err;
    }
  }

  async deleteFolder(folder: FolderRecord) {
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Delete: {
                TableName: this.table,
                Key: keys.folder(folder.userId, folder.folderId),
                ...VERSION_CONDITION,
                ExpressionAttributeValues: { ':expected': folder.version, ':owner': folder.userId },
              },
            },
          ],
        }),
      );
      return 'OK' as const;
    } catch (err) {
      if (isConflict(err)) return 'CONFLICT' as const;
      throw err;
    }
  }

  async listChildren(
    userId: string,
    parentId: string,
    opts: ChildListOptions,
    startKey?: StartKey,
  ): Promise<Page<DriveItem>> {
    const u = keys.profile(userId).PK;
    const n = opts.sort === 'name' ? 1 : 2;
    const out = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        IndexName: `GSI${n}`,
        KeyConditionExpression: opts.includeFiles
          ? `GSI${n}PK = :pk`
          : `GSI${n}PK = :pk AND begins_with(GSI${n}SK, :folders)`,
        ExpressionAttributeValues: {
          ':pk': `${u}#PARENT#${parentId}`,
          ...(opts.includeFiles ? {} : { ':folders': 'D#' }),
        },
        ScanIndexForward: opts.order === 'asc',
        Limit: opts.limit,
        ExclusiveStartKey: startKey,
      }),
    );
    return {
      items: (out.Items ?? [])
        .map((i) => toDriveItem(i, userId))
        .filter((x): x is DriveItem => x !== null),
      lastKey: out.LastEvaluatedKey,
    };
  }

  async listTrash(
    userId: string,
    group: string | undefined,
    limit: number,
    startKey?: StartKey,
  ): Promise<Page<DriveItem>> {
    const u = keys.profile(userId).PK;
    if (group !== undefined && !isValidFileId(group)) return { items: [] };
    const out = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        IndexName: 'GSI8',
        KeyConditionExpression: 'GSI8PK = :pk',
        ExpressionAttributeValues: { ':pk': group ? `${u}#TRASHROOT#${group}` : `${u}#TRASH` },
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: startKey,
      }),
    );
    return {
      items: (out.Items ?? [])
        .map((i) => toDriveItem(i, userId))
        .filter((x): x is DriveItem => x !== null),
      lastKey: out.LastEvaluatedKey,
    };
  }

  private async listFileIndex(
    userId: string,
    index: 'GSI5' | 'GSI7',
    suffix: string,
    limit: number,
    startKey?: StartKey,
  ): Promise<FileListPage> {
    const u = keys.profile(userId).PK;
    const out = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        IndexName: index,
        KeyConditionExpression: `${index}PK = :pk`,
        ExpressionAttributeValues: { ':pk': `${u}#${suffix}` },
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: startKey,
      }),
    );
    return {
      items: (out.Items ?? [])
        .map((i) => stripInternal<FileRecord>(i))
        .filter((f) => f.userId === userId && f.uploadStatus === 'AVAILABLE' && !f.deletedAt),
      lastKey: out.LastEvaluatedKey,
    };
  }

  listRecent(userId: string, limit: number, startKey?: StartKey) {
    return this.listFileIndex(userId, 'GSI5', 'ALL', limit, startKey);
  }

  listStarred(userId: string, limit: number, startKey?: StartKey) {
    return this.listFileIndex(userId, 'GSI7', 'STARRED', limit, startKey);
  }

  async search(
    userId: string,
    q: string,
    category: FileCategory | undefined,
    limit: number,
    startKey?: StartKey,
  ): Promise<Page<DriveItem>> {
    const u = keys.profile(userId).PK;
    const items: DriveItem[] = [];
    let key = startKey;
    let evaluated = 0;
    // Whole DynamoDB pages only, so the returned cursor never skips matches.
    // Stops after `limit` matches or ~2000 evaluated names per request (bounded cost).
    do {
      const out = await this.db.send(
        new QueryCommand({
          TableName: this.table,
          IndexName: 'GSI6',
          KeyConditionExpression: category
            ? 'GSI6PK = :pk AND begins_with(GSI6SK, :files)'
            : 'GSI6PK = :pk',
          FilterExpression: category
            ? 'contains(nameLower, :q) AND category = :cat'
            : 'contains(nameLower, :q)',
          ExpressionAttributeValues: {
            ':pk': `${u}#NAME`,
            ':q': q.toLowerCase(),
            ...(category ? { ':files': 'F#', ':cat': category } : {}),
          },
          Limit: 250,
          ExclusiveStartKey: key,
        }),
      );
      evaluated += out.ScannedCount ?? 0;
      for (const i of out.Items ?? []) {
        const item = toDriveItem(i, userId);
        if (item) items.push(item);
      }
      key = out.LastEvaluatedKey;
    } while (key && items.length < limit && evaluated < 2000);
    return { items, lastKey: key };
  }
}
