import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  type CreateTableCommandInput,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DynamoAuditLog } from '../../src/repositories/auditRepository.ts';
import { DynamoMetadataStore } from '../../src/repositories/metadataRepository.ts';
import { DynamoSessionStore } from '../../src/repositories/sessionRepository.ts';
import { DynamoUploadStore } from '../../src/repositories/uploadRepository.ts';
import { DynamoUserStore } from '../../src/repositories/userRepository.ts';
import type { FileCategory, FileRecord, UploadSessionRecord } from '../../src/types/models.ts';
import { originalObjectKey } from '../../src/utils/s3Keys.ts';

/**
 * Exercises the real DynamoDB expressions, transactions and indexes against DynamoDB Local.
 * The table definition is read from the CloudFormation template, so template and code
 * cannot silently diverge.
 */

const raw = new DynamoDBClient({ endpoint: process.env.DYNAMODB_ENDPOINT, region: 'us-east-1' });
const db = DynamoDBDocumentClient.from(raw, { marshallOptions: { removeUndefinedValues: true } });
const TABLE = `PersonalDrive-test-${randomUUID().slice(0, 8)}`;
const USER_A = '8f3c1b2a-1111-4c2d-9e3f-0123456789ab';
const USER_B = '9a4d2c3b-2222-4d3e-8f40-123456789abc';
const LIMIT = 1000;

function tableFromTemplate(): CreateTableCommandInput {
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
  return {
    TableName: TABLE,
    BillingMode: p.BillingMode,
    AttributeDefinitions: p.AttributeDefinitions,
    KeySchema: p.KeySchema,
    GlobalSecondaryIndexes: p.GlobalSecondaryIndexes,
  };
}

const users = new DynamoUserStore(db, TABLE);
const uploads = new DynamoUploadStore(db, TABLE);
const metadata = new DynamoMetadataStore(db, TABLE);
const sessions = new DynamoSessionStore(db, TABLE);
const audit = new DynamoAuditLog(db, TABLE);

let clock = Date.parse('2026-06-01T00:00:00.000Z');
const nextIso = () => new Date((clock += 1000)).toISOString();

function pending(userId: string, name: string, size: number, category: FileCategory = 'photo') {
  const fileId = randomUUID();
  const createdAt = nextIso();
  const s3Key = originalObjectKey('dev/', userId, fileId);
  const file: FileRecord = {
    userId,
    fileId,
    folderId: 'ROOT',
    originalName: name,
    displayName: name,
    nameLower: name.toLowerCase(),
    mimeType: 'image/jpeg',
    category,
    sizeBytes: size,
    s3Key,
    checksum: 'x'.repeat(43) + '=',
    uploadStatus: 'PENDING',
    isStarred: false,
    createdAt,
    updatedAt: createdAt,
    version: 1,
  };
  const session: UploadSessionRecord = {
    uploadSessionId: randomUUID(),
    userId,
    fileId,
    s3Key,
    expectedSizeBytes: size,
    uploadedParts: [],
    status: 'INITIATED',
    expiresAt: new Date(clock + 30 * 60_000).toISOString(),
    createdAt,
  };
  return { file, session };
}

async function uploadAvailable(
  userId: string,
  name: string,
  size: number,
  category?: FileCategory,
) {
  const { file, session } = pending(userId, name, size, category);
  expect(await uploads.reserve({ limitBytes: LIMIT * 100, file, session })).toBe('OK');
  const done = await uploads.finalize({ file, session, actualSizeBytes: size, nowIso: nextIso() });
  if (done === 'NOT_PENDING') throw new Error('unexpected');
  return done;
}

beforeAll(async () => {
  await raw.send(new CreateTableCommand(tableFromTemplate()));
});

afterAll(async () => {
  await raw.send(new DeleteTableCommand({ TableName: TABLE })).catch(() => undefined);
  raw.destroy();
});

describe('quota reservation (transactional, conditional)', () => {
  it('reserves within quota and rejects beyond it', async () => {
    await users.ensureProfile(USER_A, null, LIMIT);
    const a = pending(USER_A, 'a.jpg', 600);
    expect(await uploads.reserve({ limitBytes: LIMIT, ...a })).toBe('OK');
    const b = pending(USER_A, 'b.jpg', 500);
    expect(await uploads.reserve({ limitBytes: LIMIT, ...b })).toBe('QUOTA_EXCEEDED');
    // Nothing from the rejected attempt was written.
    expect(await metadata.getFile(USER_A, b.file.fileId)).toBeNull();
    expect(await uploads.getSession(USER_A, b.session.uploadSessionId)).toBeNull();
    const p = await users.getProfile(USER_A);
    expect(p).toMatchObject({
      storageReservedBytes: 600,
      allocatedBytes: 600,
      storageUsedBytes: 0,
    });
    // Clean up for later tests.
    expect(
      await uploads.release({ session: a.session, status: 'ABORTED', nowIso: nextIso() }),
    ).toBe(true);
  });

  it('concurrent uploads cannot exceed the quota', async () => {
    const user = randomUUID();
    await users.ensureProfile(user, null, LIMIT);
    const attempts = Array.from({ length: 10 }, (_, i) => pending(user, `c${i}.jpg`, 300));
    const results = await Promise.all(
      attempts.map((x) => uploads.reserve({ limitBytes: LIMIT, ...x }).catch(() => 'ERROR')),
    );
    const ok = results.filter((r) => r === 'OK').length;
    expect(ok).toBe(3); // 3 × 300 = 900 ≤ 1000 < 4 × 300
    const p = await users.getProfile(user);
    expect(p?.allocatedBytes).toBe(900);
    expect(p?.storageReservedBytes).toBe(900);
  });

  it('rejects a reservation if the limit changed since it was read', async () => {
    const user = randomUUID();
    await users.ensureProfile(user, null, LIMIT);
    const x = pending(user, 'x.jpg', 10);
    expect(await uploads.reserve({ limitBytes: LIMIT * 2, ...x })).toBe('QUOTA_EXCEEDED');
  });
});

describe('finalize and release', () => {
  it('finalizes once: file AVAILABLE + indexed, counters moved, session COMPLETED', async () => {
    const user = randomUUID();
    await users.ensureProfile(user, null, LIMIT);
    const x = pending(user, 'Holiday.JPG', 250, 'photo');
    await uploads.reserve({ limitBytes: LIMIT, ...x });
    const done = await uploads.finalize({
      ...x,
      actualSizeBytes: 250,
      versionId: 'v1',
      nowIso: nextIso(),
    });
    expect(done).not.toBe('NOT_PENDING');
    const stored = await metadata.getFile(user, x.file.fileId);
    expect(stored).toMatchObject({ uploadStatus: 'AVAILABLE', s3VersionId: 'v1', version: 2 });
    expect(stored).not.toHaveProperty('GSI1PK'); // internal attributes stripped
    expect(await users.getProfile(user)).toMatchObject({
      storageReservedBytes: 0,
      storageUsedBytes: 250,
      allocatedBytes: 250,
      photoBytes: 250,
    });
    expect((await uploads.getSession(user, x.session.uploadSessionId))?.status).toBe('COMPLETED');

    // Idempotency: a second finalize does not double count.
    expect(await uploads.finalize({ ...x, actualSizeBytes: 250, nowIso: nextIso() })).toBe(
      'NOT_PENDING',
    );
    expect((await users.getProfile(user))?.storageUsedBytes).toBe(250);
    // Release after completion is refused.
    expect(
      await uploads.release({ session: x.session, status: 'ABORTED', nowIso: nextIso() }),
    ).toBe(false);
  });

  it('releases once: pending file removed, reservation returned', async () => {
    const user = randomUUID();
    await users.ensureProfile(user, null, LIMIT);
    const x = pending(user, 'cancel.jpg', 400);
    await uploads.reserve({ limitBytes: LIMIT, ...x });
    expect(
      await uploads.release({ session: x.session, status: 'ABORTED', nowIso: nextIso() }),
    ).toBe(true);
    expect(await metadata.getFile(user, x.file.fileId)).toBeNull();
    expect(await users.getProfile(user)).toMatchObject({
      storageReservedBytes: 0,
      allocatedBytes: 0,
    });
    expect((await uploads.getSession(user, x.session.uploadSessionId))?.status).toBe('ABORTED');
    expect(
      await uploads.release({ session: x.session, status: 'ABORTED', nowIso: nextIso() }),
    ).toBe(false);
    expect((await users.getProfile(user))?.storageReservedBytes).toBe(0);
    // Finalize after release is refused.
    expect(await uploads.finalize({ ...x, actualSizeBytes: 400, nowIso: nextIso() })).toBe(
      'NOT_PENDING',
    );
  });

  it('lists only expired INITIATED sessions of the caller', async () => {
    const user = randomUUID();
    await users.ensureProfile(user, null, LIMIT);
    const old = pending(user, 'old.jpg', 10);
    old.session.expiresAt = '2020-01-01T00:00:00.000Z';
    const fresh = pending(user, 'fresh.jpg', 10);
    await uploads.reserve({ limitBytes: LIMIT, ...old });
    await uploads.reserve({ limitBytes: LIMIT, ...fresh });
    const stale = await uploads.listStaleSessions(user, new Date(clock).toISOString(), 10);
    expect(stale.map((s) => s.uploadSessionId)).toEqual([old.session.uploadSessionId]);
    expect(await uploads.listStaleSessions(USER_B, new Date(clock).toISOString(), 10)).toEqual([]);
  });
});

describe('owner-scoped reads and listings', () => {
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    await users.ensureProfile(USER_B, null, LIMIT * 100);
    for (const [name, size, cat] of [
      ['banana.jpg', 300, 'photo'],
      ['Apple.jpg', 100, 'photo'],
      ['clip.mp4', 900, 'video'],
      ['notes.pdf', 50, 'document'],
    ] as const) {
      ids[name] = (await uploadAvailable(USER_B, name, size, cat)).fileId;
    }
    // A pending upload must never be listed.
    const p = pending(USER_B, 'pending.jpg', 5);
    await uploads.reserve({ limitBytes: LIMIT * 100, ...p });
  });

  it('sorts by name (case-insensitive), date and size', async () => {
    const q = { folderId: 'ROOT', limit: 50 } as const;
    const byName = await metadata.listFiles(USER_B, { ...q, sort: 'name', order: 'asc' });
    expect(byName.items.map((f) => f.displayName)).toEqual([
      'Apple.jpg',
      'banana.jpg',
      'clip.mp4',
      'notes.pdf',
    ]);
    const byDateDesc = await metadata.listFiles(USER_B, { ...q, sort: 'date', order: 'desc' });
    expect(byDateDesc.items.map((f) => f.displayName)).toEqual([
      'notes.pdf',
      'clip.mp4',
      'Apple.jpg',
      'banana.jpg',
    ]);
    const bySize = await metadata.listFiles(USER_B, { ...q, sort: 'size', order: 'desc' });
    expect(bySize.items.map((f) => f.sizeBytes)).toEqual([900, 300, 100, 50]);
  });

  it('filters by category via the category index', async () => {
    const photos = await metadata.listFiles(USER_B, {
      folderId: 'ROOT',
      limit: 50,
      sort: 'date',
      order: 'desc',
      category: 'photo',
    });
    expect(photos.items.map((f) => f.displayName)).toEqual(['Apple.jpg', 'banana.jpg']);
  });

  it('paginates with LastEvaluatedKey', async () => {
    const q = { folderId: 'ROOT', limit: 2, sort: 'name', order: 'asc' } as const;
    const p1 = await metadata.listFiles(USER_B, q);
    expect(p1.items).toHaveLength(2);
    expect(p1.lastKey).toBeDefined();
    const p2 = await metadata.listFiles(USER_B, q, p1.lastKey);
    expect(p2.items.map((f) => f.displayName)).toEqual(['clip.mp4', 'notes.pdf']);
  });

  it("never returns another user's files", async () => {
    expect(await metadata.getFile(USER_A, ids['banana.jpg']!)).toBeNull();
    const aList = await metadata.listFiles(USER_A, {
      folderId: 'ROOT',
      limit: 50,
      sort: 'name',
      order: 'asc',
    });
    expect(aList.items.find((f) => f.userId === USER_B)).toBeUndefined();
  });
});

describe('sessions and audit', () => {
  it('stores, touches and deletes sessions', async () => {
    const hash = 'c'.repeat(64);
    await sessions.create(hash, {
      userId: USER_A,
      email: null,
      createdAt: 1,
      lastSeenAt: 1,
      absoluteExpiresAt: 2_000_000_000_000,
    });
    await sessions.touch(hash, 5);
    expect((await sessions.get(hash))?.lastSeenAt).toBe(5);
    await sessions.delete(hash);
    expect(await sessions.get(hash)).toBeNull();
    await expect(sessions.touch(hash, 6)).rejects.toMatchObject({
      name: 'ConditionalCheckFailedException',
    });
  });

  it('records audit events', async () => {
    await expect(
      audit.record({ userId: USER_A, action: 'LOGIN', resourceId: '-', result: 'SUCCESS' }),
    ).resolves.toBeUndefined();
  });
});
