import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import type { Router } from 'express';
import { createApp } from '../src/app.ts';
import { loadAuthConfig, type AuthConfig } from '../src/config/auth.ts';
import { loadConfig, type AppConfig } from '../src/config/env.ts';
import type { AuditInput, AuditLog } from '../src/repositories/auditRepository.ts';
import type {
  DriveItem,
  FileListPage,
  FileListQuery,
  MetadataStore,
  Page,
  WriteResult,
} from '../src/repositories/metadataRepository.ts';
import {
  CATEGORY_COUNTER,
  type FinalizeInput,
  type ReleaseInput,
  type ReserveInput,
  type UploadStore,
} from '../src/repositories/uploadRepository.ts';
import { DriveService } from '../src/services/driveService.ts';
import { FileService } from '../src/services/fileService.ts';
import type {
  ObjectStorage,
  PresignedPostRequest,
  PresignGetRequest,
  PresignPartRequest,
  StoredObjectInfo,
  StoredPart,
} from '../src/services/objectStorage.ts';
import { UploadService } from '../src/services/uploadService.ts';
import type { SessionStore } from '../src/repositories/sessionRepository.ts';
import { newProfile, type UserStore } from '../src/repositories/userRepository.ts';
import { AuthService, type IdTokenVerifier } from '../src/services/authService.ts';
import type { AppServices } from '../src/services/index.ts';
import { SessionService } from '../src/services/sessionService.ts';
import type {
  FileRecord,
  FolderRecord,
  SessionRecord,
  UploadSessionRecord,
  UserProfile,
} from '../src/types/models.ts';
import { SESSION_COOKIE } from '../src/utils/cookies.ts';
import { createLogger } from '../src/utils/logger.ts';

export const APP_ORIGIN = 'http://localhost:5173';
export const COGNITO_DOMAIN = 'https://synthetic-test.auth.us-east-1.amazoncognito.com';
export const USER_POOL_ID = 'us-east-1_SyntheticPool1';
export const CLIENT_ID = 'syntheticclientid0000000001';

/** Synthetic, non-secret configuration for tests. Never uses the real .env. */
export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    AWS_REGION: 'us-east-1',
    S3_BUCKET_NAME: 'synthetic-test-bucket',
    LOG_LEVEL: 'silent',
    CORS_ALLOWED_ORIGINS: APP_ORIGIN,
    ...overrides,
  });
}

export function testAuthConfig(overrides: Record<string, string> = {}): AuthConfig {
  return loadAuthConfig({
    NODE_ENV: 'test',
    COGNITO_USER_POOL_ID: USER_POOL_ID,
    COGNITO_CLIENT_ID: CLIENT_ID,
    COGNITO_CLIENT_SECRET: 'synthetic-client-secret-not-real-0000',
    COGNITO_DOMAIN,
    APP_ORIGIN,
    SESSION_SECRET: 'synthetic-session-secret-for-tests-only-0123456789',
    DYNAMODB_TABLE_NAME: 'PersonalDrive-test',
    ...overrides,
  });
}

/** Captures log lines in memory so tests can assert on what was (not) logged. */
export function memoryLogger(level = 'info') {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { logger: createLogger(level, stream), lines };
}

// ---------- In-memory fakes (same interfaces as the DynamoDB implementations) ----------

export class MemorySessionStore implements SessionStore {
  readonly items = new Map<string, SessionRecord>();
  async create(hash: string, record: SessionRecord) {
    if (this.items.has(hash))
      throw Object.assign(new Error('exists'), { name: 'ConditionalCheckFailedException' });
    this.items.set(hash, { ...record });
  }
  async get(hash: string) {
    const r = this.items.get(hash);
    return r ? { ...r } : null;
  }
  async touch(hash: string, lastSeenAt: number) {
    const r = this.items.get(hash);
    if (!r) throw Object.assign(new Error('missing'), { name: 'ConditionalCheckFailedException' });
    r.lastSeenAt = lastSeenAt;
  }
  async delete(hash: string) {
    this.items.delete(hash);
  }
}

export class MemoryUserStore implements UserStore {
  readonly profiles = new Map<string, UserProfile>();
  async ensureProfile(userId: string, email: string | null, limit: number) {
    const existing = this.profiles.get(userId);
    if (existing) return existing;
    const p = newProfile(userId, email, limit, new Date().toISOString());
    this.profiles.set(userId, p);
    return p;
  }
  async getProfile(userId: string) {
    return this.profiles.get(userId) ?? null;
  }
}

export class MemoryAuditLog implements AuditLog {
  readonly events: AuditInput[] = [];
  async record(e: AuditInput) {
    this.events.push(e);
  }
}

export class MemoryMetadataStore implements MetadataStore {
  readonly files = new Map<string, FileRecord>();
  readonly folders = new Map<string, FolderRecord>();
  async getFile(userId: string, fileId: string) {
    const f = this.files.get(`${userId}/${fileId}`);
    return f ?? null;
  }
  async getFolder(userId: string, folderId: string) {
    return this.folders.get(`${userId}/${folderId}`) ?? null;
  }
  /** Same semantics as the DynamoDB indexes; lastKey = {offset}. */
  async listFiles(
    userId: string,
    q: FileListQuery,
    startKey?: Record<string, unknown>,
  ): Promise<FileListPage> {
    const all = [...this.files.values()].filter(
      (f) =>
        f.userId === userId &&
        f.uploadStatus === 'AVAILABLE' &&
        !f.deletedAt &&
        (q.category ? f.category === q.category : f.folderId === q.folderId),
    );
    const key = (f: FileRecord) =>
      q.category || q.sort === 'date'
        ? f.createdAt
        : q.sort === 'name'
          ? f.nameLower
          : String(f.sizeBytes).padStart(16, '0');
    all.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    if (q.order === 'desc') all.reverse();
    const offset = Number(startKey?.offset ?? 0);
    const items = all.slice(offset, offset + q.limit);
    const next = offset + q.limit;
    return { items, lastKey: next < all.length ? { offset: next } : undefined };
  }
  // Phase 4 organisation features are tested against the real DynamoDB repository on
  // DynamoDB Local (tests/dynamo); the in-memory fake only covers Phase 1-3 paths.
  private unsupported(): never {
    throw new Error('Not supported by MemoryMetadataStore; use tests/dynamo');
  }
  createFolder(): Promise<WriteResult> {
    return this.unsupported();
  }
  /** Version-checked save without counter changes (quota deltas: see tests/dynamo). */
  async saveFile(next: FileRecord, expectedVersion: number, delta?: unknown): Promise<WriteResult> {
    if (delta) return this.unsupported();
    const k = `${next.userId}/${next.fileId}`;
    if (this.files.get(k)?.version !== expectedVersion) return 'CONFLICT';
    this.files.set(k, { ...next });
    return 'OK';
  }
  saveFolder(): Promise<WriteResult> {
    return this.unsupported();
  }
  deleteFile(): Promise<WriteResult> {
    return this.unsupported();
  }
  deleteFolder(): Promise<WriteResult> {
    return this.unsupported();
  }
  listChildren(): Promise<Page<DriveItem>> {
    return this.unsupported();
  }
  listTrash(): Promise<Page<DriveItem>> {
    return this.unsupported();
  }
  listRecent(): Promise<FileListPage> {
    return this.unsupported();
  }
  listStarred(): Promise<FileListPage> {
    return this.unsupported();
  }
  search(): Promise<Page<DriveItem>> {
    return this.unsupported();
  }
}

/** In-memory UploadStore with the same transactional outcomes as DynamoUploadStore. */
export class MemoryUploadStore implements UploadStore {
  readonly sessions = new Map<string, UploadSessionRecord>();
  private readonly users: MemoryUserStore;
  private readonly metadata: MemoryMetadataStore;
  constructor(users: MemoryUserStore, metadata: MemoryMetadataStore) {
    this.users = users;
    this.metadata = metadata;
  }
  async reserve({ limitBytes, file, session }: ReserveInput) {
    const p = this.users.profiles.get(file.userId);
    const n = session.expectedSizeBytes;
    if (!p || p.storageLimitBytes !== limitBytes || p.allocatedBytes > limitBytes - n) {
      return 'QUOTA_EXCEEDED' as const;
    }
    p.storageReservedBytes += n;
    p.allocatedBytes += n;
    this.metadata.files.set(`${file.userId}/${file.fileId}`, { ...file });
    this.sessions.set(`${session.userId}/${session.uploadSessionId}`, { ...session });
    return 'OK' as const;
  }
  async getSession(userId: string, id: string) {
    const s = this.sessions.get(`${userId}/${id}`);
    return s ? { ...s } : null;
  }
  async finalize({ file, session, actualSizeBytes, versionId, nowIso }: FinalizeInput) {
    const k = `${file.userId}/${file.fileId}`;
    const current = this.metadata.files.get(k);
    const s = this.sessions.get(`${session.userId}/${session.uploadSessionId}`);
    if (current?.uploadStatus !== 'PENDING' || s?.status !== 'INITIATED')
      return 'NOT_PENDING' as const;
    const done: FileRecord = {
      ...current,
      sizeBytes: actualSizeBytes,
      uploadStatus: 'AVAILABLE',
      updatedAt: nowIso,
      version: current.version + 1,
      ...(versionId ? { s3VersionId: versionId } : {}),
    };
    this.metadata.files.set(k, done);
    s.status = 'COMPLETED';
    const p = this.users.profiles.get(file.userId)!;
    p.storageReservedBytes -= session.expectedSizeBytes;
    p.storageUsedBytes += actualSizeBytes;
    p.allocatedBytes += actualSizeBytes - session.expectedSizeBytes;
    (p as unknown as Record<string, number>)[CATEGORY_COUNTER[file.category]]! += actualSizeBytes;
    return done;
  }
  async release({ session, status }: ReleaseInput) {
    const s = this.sessions.get(`${session.userId}/${session.uploadSessionId}`);
    const fk = `${session.userId}/${session.fileId}`;
    if (s?.status !== 'INITIATED' || this.metadata.files.get(fk)?.uploadStatus !== 'PENDING') {
      return false;
    }
    s.status = status;
    this.metadata.files.delete(fk);
    const p = this.users.profiles.get(session.userId)!;
    p.storageReservedBytes -= session.expectedSizeBytes;
    p.allocatedBytes -= session.expectedSizeBytes;
    return true;
  }
  async listCleanupSessions(userId: string, nowIso: string, max: number) {
    return [...this.sessions.values()]
      .filter(
        (s) =>
          s.userId === userId &&
          ['ABORTED', 'EXPIRED', 'FAILED'].includes(s.status) &&
          s.expiresAt < nowIso &&
          (s.method ?? 'POST') === 'POST' &&
          !(s as { cleanedAt?: string }).cleanedAt,
      )
      .slice(0, max);
  }
  async markCleaned(userId: string, id: string, nowIso: string) {
    const s = this.sessions.get(`${userId}/${id}`);
    if (s) (s as { cleanedAt?: string }).cleanedAt = nowIso;
  }
  async listStaleSessions(userId: string, nowIso: string, max: number) {
    return [...this.sessions.values()]
      .filter((s) => s.userId === userId && s.status === 'INITIATED' && s.expiresAt < nowIso)
      .slice(0, max);
  }
}

interface FakeObject {
  bytes: Buffer;
  sse?: string;
  checksum?: string;
}

/** Fake S3: records presign calls; tests "upload" by calling put(). */
export class FakeObjectStorage implements ObjectStorage {
  readonly objects = new Map<string, FakeObject>();
  readonly posts: PresignedPostRequest[] = [];
  readonly gets: PresignGetRequest[] = [];
  readonly deleted: string[] = [];
  async presignPost(req: PresignedPostRequest) {
    this.posts.push(req);
    return {
      url: 'https://synthetic-test-bucket.s3.us-east-1.amazonaws.com/',
      fields: {
        key: req.key,
        'Content-Type': req.contentType,
        Policy: 'synthetic',
        'X-Amz-Signature': 'synthetic-signature',
      },
    };
  }
  /** Simulates the browser's direct upload (honest by default). */
  put(key: string, bytes: Buffer, opts: { sse?: string | null; checksum?: string } = {}) {
    this.objects.set(key, {
      bytes,
      sse: opts.sse === null ? undefined : (opts.sse ?? 'AES256'),
      checksum: opts.checksum ?? createHash('sha256').update(bytes).digest('base64'),
    });
  }
  async head(key: string): Promise<StoredObjectInfo | null> {
    const o = this.objects.get(key);
    return o
      ? {
          sizeBytes: o.bytes.length,
          checksumSha256: o.checksum,
          serverSideEncryption: o.sse,
          versionId: 'v-synthetic',
        }
      : null;
  }
  async readHead(key: string, bytes: number) {
    return (this.objects.get(key)?.bytes ?? Buffer.alloc(0)).subarray(0, bytes);
  }
  async delete(key: string) {
    this.deleted.push(key);
    this.objects.delete(key);
  }
  // ---- multipart (in-memory) ----
  readonly multiparts = new Map<string, { key: string; parts: Map<number, Buffer> }>();
  readonly partPresigns: PresignPartRequest[] = [];
  readonly aborted: string[] = [];
  private multipartSeq = 0;
  async createMultipart(key: string) {
    const id = `mpu-${++this.multipartSeq}`;
    this.multiparts.set(id, { key, parts: new Map() });
    return id;
  }
  async presignPart(req: PresignPartRequest) {
    this.partPresigns.push(req);
    return {
      url: `https://synthetic-test-bucket.s3.us-east-1.amazonaws.com/${req.key}?partNumber=${req.partNumber}&X-Amz-Signature=synthetic`,
      headers: { 'x-amz-checksum-sha256': req.checksumSha256 },
    };
  }
  /** Simulates the browser PUT of one part. */
  putPart(uploadId: string, partNumber: number, bytes: Buffer) {
    this.multiparts.get(uploadId)!.parts.set(partNumber, bytes);
  }
  async listParts(_key: string, uploadId: string): Promise<StoredPart[] | null> {
    const mpu = this.multiparts.get(uploadId);
    if (!mpu) return null;
    return [...mpu.parts.entries()]
      .sort(([a], [b]) => a - b)
      .map(([partNumber, bytes]) => ({
        partNumber,
        sizeBytes: bytes.length,
        etag: `"etag-${partNumber}"`,
        checksumSha256: createHash('sha256').update(bytes).digest('base64'),
      }));
  }
  async completeMultipart(key: string, uploadId: string, parts: StoredPart[]) {
    const mpu = this.multiparts.get(uploadId)!;
    const bytes = Buffer.concat(parts.map((p) => mpu.parts.get(p.partNumber)!));
    this.put(key, bytes, { checksum: `${'C'.repeat(43)}=-${parts.length}` });
    this.multiparts.delete(uploadId);
  }
  async abortMultipart(_key: string, uploadId: string) {
    this.aborted.push(uploadId);
    this.multiparts.delete(uploadId);
  }

  async presignGet(req: PresignGetRequest) {
    this.gets.push(req);
    return `https://synthetic-test-bucket.s3.us-east-1.amazonaws.com/${req.key}?X-Amz-Signature=synthetic-presigned-signature`;
  }
}

export interface TestServiceOptions {
  verifier?: IdTokenVerifier;
  fetchFn?: typeof fetch;
  now?: () => number;
  authOverrides?: Record<string, string>;
}

export function createTestServices(
  opts: TestServiceOptions = {},
  config: AppConfig = testConfig(),
) {
  const authConfig = testAuthConfig(opts.authOverrides);
  const users = new MemoryUserStore();
  const metadata = new MemoryMetadataStore();
  const stores = {
    sessions: new MemorySessionStore(),
    users,
    audit: new MemoryAuditLog(),
    metadata,
    uploads: new MemoryUploadStore(users, metadata),
    storage: new FakeObjectStorage(),
  };
  const fileService = new FileService({
    config,
    metadata: stores.metadata,
    storage: stores.storage,
    cursorKey: authConfig.cursorKey,
  });
  const services: AppServices = {
    authConfig,
    authService: new AuthService(
      authConfig,
      opts.verifier ?? { verify: async () => Promise.reject(new Error('no verifier configured')) },
      opts.fetchFn ?? (async () => new Response('{}', { status: 500 })),
    ),
    sessions: new SessionService(stores.sessions, authConfig, opts.now),
    users: stores.users,
    audit: stores.audit,
    metadata: stores.metadata,
    uploadService: new UploadService({
      config,
      uploads: stores.uploads,
      metadata: stores.metadata,
      users: stores.users,
      audit: stores.audit,
      storage: stores.storage,
      defaultLimitBytes: authConfig.defaultStorageLimitBytes,
      now: opts.now,
    }),
    fileService,
    driveService: new DriveService({
      config,
      metadata: stores.metadata,
      storage: stores.storage,
      audit: stores.audit,
      files: fileService,
      cursorKey: authConfig.cursorKey,
      now: opts.now,
    }),
  };
  return { services, stores, authConfig };
}

export function buildTestApp(
  overrides: Record<string, string> = {},
  opts: TestServiceOptions & { apiRouter?: Router; logLevel?: string } = {},
) {
  const config = testConfig(overrides);
  const { logger, lines } = memoryLogger(opts.logLevel ?? 'info');
  const { services, stores, authConfig } = createTestServices(opts, config);
  const app = createApp({ config, logger, services, apiRouter: opts.apiRouter });
  return { app, config, services, stores, authConfig, logLines: lines };
}

/** Creates a real server-side session for `userId` and returns the cookie + CSRF token. */
export async function signIn(services: AppServices, userId: string, email: string | null = null) {
  await services.users.ensureProfile(userId, email, services.authConfig.defaultStorageLimitBytes);
  const { sessionId } = await services.sessions.create(userId, email);
  return {
    sessionId,
    cookie: `${SESSION_COOKIE}=${sessionId}`,
    csrfToken: services.sessions.csrfTokenFor(sessionId),
  };
}

export const USER_A = '8f3c1b2a-1111-4c2d-9e3f-0123456789ab';
export const USER_B = '9a4d2c3b-2222-4d3e-8f40-123456789abc';
