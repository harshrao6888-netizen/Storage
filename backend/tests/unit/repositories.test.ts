import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, describe, expect, it } from 'vitest';
import { DynamoAuditLog } from '../../src/repositories/auditRepository.ts';
import { DynamoMetadataStore } from '../../src/repositories/metadataRepository.ts';
import { DynamoSessionStore } from '../../src/repositories/sessionRepository.ts';
import { DynamoUserStore } from '../../src/repositories/userRepository.ts';
import { newFileId } from '../../src/utils/s3Keys.ts';
import { USER_A, USER_B } from '../helpers.ts';

const ddb = mockClient(DynamoDBDocumentClient);
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));
const TABLE = 'PersonalDrive-test';
const HASH = 'b'.repeat(64);

afterEach(() => ddb.reset());

describe('DynamoSessionStore', () => {
  it('writes a hashed key, conditional create and a TTL beyond absolute expiry', async () => {
    ddb.on(PutCommand).resolves({});
    await new DynamoSessionStore(doc, TABLE).create(HASH, {
      userId: USER_A,
      email: null,
      createdAt: 1,
      lastSeenAt: 1,
      absoluteExpiresAt: 3_600_000,
    });
    const input = ddb.commandCalls(PutCommand)[0]!.args[0].input;
    expect(input.Item).toMatchObject({ PK: `SESSION#${HASH}`, SK: 'SESSION', userId: USER_A });
    expect(input.Item!.ttl).toBeGreaterThan(3600);
    expect(input.ConditionExpression).toBe('attribute_not_exists(PK)');
    expect(Object.keys(input.Item!)).not.toContain('token');
  });

  it('uses consistent reads and conditional touch', async () => {
    ddb.on(GetCommand).resolves({});
    ddb.on(UpdateCommand).resolves({});
    ddb.on(DeleteCommand).resolves({});
    const store = new DynamoSessionStore(doc, TABLE);
    expect(await store.get(HASH)).toBeNull();
    await store.touch(HASH, 5);
    await store.delete(HASH);
    expect(ddb.commandCalls(GetCommand)[0]!.args[0].input.ConsistentRead).toBe(true);
    expect(ddb.commandCalls(UpdateCommand)[0]!.args[0].input.ConditionExpression).toBe(
      'attribute_exists(PK)',
    );
  });
});

describe('DynamoUserStore', () => {
  it('creates the profile once (conditional) and returns the existing one on retry', async () => {
    const store = new DynamoUserStore(doc, TABLE);
    ddb.on(PutCommand).resolves({});
    const created = await store.ensureProfile(USER_A, 'owner@example.com', 100);
    expect(created).toMatchObject({
      storageLimitBytes: 100,
      storageUsedBytes: 0,
      allocatedBytes: 0,
    });
    expect(ddb.commandCalls(PutCommand)[0]!.args[0].input.ConditionExpression).toBe(
      'attribute_not_exists(PK)',
    );

    ddb.reset();
    ddb
      .on(PutCommand)
      .rejects(Object.assign(new Error('exists'), { name: 'ConditionalCheckFailedException' }));
    ddb.on(GetCommand).resolves({
      Item: { PK: `USER#${USER_A}`, SK: 'PROFILE', ...created, storageUsedBytes: 42 },
    });
    const existing = await store.ensureProfile(USER_A, 'owner@example.com', 100);
    expect(existing.storageUsedBytes).toBe(42);
    expect(existing).not.toHaveProperty('PK');
  });
});

describe('DynamoMetadataStore (owner-scoped reads)', () => {
  it('reads from the caller partition only', async () => {
    ddb.on(GetCommand).resolves({});
    const id = newFileId();
    await new DynamoMetadataStore(doc, TABLE).getFile(USER_B, id);
    expect(ddb.commandCalls(GetCommand)[0]!.args[0].input.Key).toEqual({
      PK: `USER#${USER_B}`,
      SK: `FILE#${id}`,
    });
  });

  it('returns null for malformed ids without querying DynamoDB', async () => {
    const store = new DynamoMetadataStore(doc, TABLE);
    expect(await store.getFile(USER_A, '../other')).toBeNull();
    expect(await store.getFolder(USER_A, 'FOLDER#x')).toBeNull();
    expect(ddb.calls()).toHaveLength(0);
  });

  it('never returns an item whose stored owner differs from the caller', async () => {
    const id = newFileId();
    ddb
      .on(GetCommand)
      .resolves({ Item: { PK: `USER#${USER_A}`, SK: `FILE#${id}`, userId: USER_B, fileId: id } });
    expect(await new DynamoMetadataStore(doc, TABLE).getFile(USER_A, id)).toBeNull();
  });

  it('strips internal key and index attributes', async () => {
    const id = newFileId();
    ddb.on(GetCommand).resolves({
      Item: {
        PK: `USER#${USER_A}`,
        SK: `FILE#${id}`,
        GSI1PK: 'x',
        GSI1SK: 'y',
        entity: 'FILE',
        userId: USER_A,
        fileId: id,
      },
    });
    const f = await new DynamoMetadataStore(doc, TABLE).getFile(USER_A, id);
    expect(f).toEqual({ userId: USER_A, fileId: id });
  });
});

describe('DynamoAuditLog', () => {
  it('records only ids, action, result and time (no names/IPs) with retention TTL', async () => {
    ddb.on(PutCommand).resolves({});
    await new DynamoAuditLog(doc, TABLE).record({
      userId: USER_A,
      action: 'LOGIN',
      resourceId: '-',
      result: 'SUCCESS',
    });
    const item = ddb.commandCalls(PutCommand)[0]!.args[0].input.Item!;
    expect(item.PK).toBe(`USER#${USER_A}#AUDIT`);
    expect(Object.keys(item).sort()).toEqual(
      [
        'PK',
        'SK',
        'action',
        'entity',
        'eventId',
        'resourceId',
        'result',
        'timestamp',
        'ttl',
        'userId',
      ].sort(),
    );
  });
});
