import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config/env.ts';
import type { AuditLog } from '../repositories/auditRepository.ts';
import type { MetadataStore } from '../repositories/metadataRepository.ts';
import type { UploadStore } from '../repositories/uploadRepository.ts';
import type { UserStore } from '../repositories/userRepository.ts';
import type { FileRecord, UploadSessionRecord } from '../types/models.ts';
import { ROOT_FOLDER_ID } from '../types/models.ts';
import { AppError } from '../utils/errors.ts';
import { isOwnedKey, isValidFileId, originalObjectKey } from '../utils/s3Keys.ts';
import {
  allowlistSummary,
  extensionOf,
  matchesSignature,
  resolveFileType,
  ruleForExtension,
  sanitizeFileName,
  SIGNATURE_BYTES,
} from '../validators/fileTypes.ts';
import type { ObjectStorage } from './objectStorage.ts';

export interface InitiateInput {
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  checksumSha256: string;
  folderId: string;
}

export interface InitiateResult {
  uploadId: string;
  fileId: string;
  url: string;
  fields: Record<string, string>;
  expiresAt: string;
}

export type UploadOutcome =
  | { kind: 'available'; file: FileRecord }
  | { kind: 'not_received' }
  | { kind: 'rejected'; reason: string };

/** Extra time after the presigned POST expires before a session counts as abandoned. */
const SESSION_GRACE_MS = 15 * 60_000;
const SWEEP_MAX = 10;

export interface UploadServiceDeps {
  config: AppConfig;
  uploads: UploadStore;
  metadata: MetadataStore;
  users: UserStore;
  audit: AuditLog;
  storage: ObjectStorage;
  defaultLimitBytes: number;
  now?: () => number;
  log?: (event: string, fields: Record<string, unknown>) => void;
}

/**
 * Secure upload workflow (direct browser → S3):
 *  initiate → validate + reserve quota + presigned POST pinned to key/size/type/SHA-256/SSE
 *  complete → HeadObject (size, checksum, encryption) + signature bytes → AVAILABLE
 * Nothing becomes visible before verification, and every state change is transactional.
 */
export class UploadService {
  private readonly d: UploadServiceDeps;
  private readonly now: () => number;

  constructor(deps: UploadServiceDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
  }

  policy() {
    return {
      maxFileSizeBytes: this.d.config.uploads.maxSingleUploadBytes,
      allowed: allowlistSummary(),
    };
  }

  async initiate(userId: string, input: InitiateInput): Promise<InitiateResult> {
    const name = sanitizeFileName(input.fileName);
    if (!name) throw new AppError(400, 'VALIDATION_FAILED', 'The file name is not valid.');

    const type = resolveFileType(name, input.mimeType);
    if (!type.ok) {
      throw new AppError(
        415,
        'UNSUPPORTED_FILE_TYPE',
        type.reason === 'MIME_MISMATCH'
          ? 'The file type does not match its extension.'
          : 'This file type is not supported.',
      );
    }
    if (input.sizeBytes > this.d.config.uploads.maxSingleUploadBytes) {
      throw new AppError(
        413,
        'FILE_TOO_LARGE',
        `Files larger than ${Math.floor(this.d.config.uploads.maxSingleUploadBytes / 1024 ** 2)} MB are not supported yet.`,
      );
    }
    if (input.folderId !== ROOT_FOLDER_ID) {
      // Folders arrive in Phase 4; until then only the root is a valid destination.
      const folder = await this.d.metadata.getFolder(userId, input.folderId);
      if (!folder || folder.deletedAt) throw AppError.notFound('Folder not found.');
    }

    // Opportunistic cleanup of this user's abandoned uploads (releases stale reservations).
    await this.sweepStale(userId).catch((err: unknown) =>
      this.d.log?.('upload_sweep_failed', { type: (err as Error)?.name }),
    );

    const profile = await this.d.users.ensureProfile(userId, null, this.d.defaultLimitBytes);
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const ttl = this.d.config.uploads.uploadUrlTtlSeconds;
    const fileId = randomUUID();
    const uploadId = randomUUID();
    const s3Key = originalObjectKey(this.d.config.s3.keyPrefix, userId, fileId);

    const file: FileRecord = {
      userId,
      fileId,
      folderId: input.folderId,
      originalName: name,
      displayName: name,
      nameLower: name.toLowerCase(),
      mimeType: type.mimeType,
      category: type.rule.category,
      sizeBytes: input.sizeBytes,
      s3Key,
      checksum: input.checksumSha256,
      uploadStatus: 'PENDING',
      isStarred: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };
    const session: UploadSessionRecord = {
      uploadSessionId: uploadId,
      userId,
      fileId,
      s3Key,
      expectedSizeBytes: input.sizeBytes,
      uploadedParts: [],
      status: 'INITIATED',
      expiresAt: new Date(nowMs + ttl * 1000 + SESSION_GRACE_MS).toISOString(),
      createdAt: nowIso,
    };

    const reserved = await this.d.uploads.reserve({
      limitBytes: profile.storageLimitBytes,
      file,
      session,
    });
    if (reserved === 'QUOTA_EXCEEDED') {
      throw new AppError(413, 'QUOTA_EXCEEDED', 'Not enough storage space for this file.');
    }

    const post = await this.d.storage.presignPost({
      key: s3Key,
      contentType: type.mimeType,
      sizeBytes: input.sizeBytes,
      checksumSha256: input.checksumSha256,
      expiresInSeconds: ttl,
    });
    await this.d.audit
      .record({ userId, action: 'UPLOAD_INITIATE', resourceId: fileId, result: 'SUCCESS' })
      .catch(() => undefined);
    return {
      uploadId,
      fileId,
      url: post.url,
      fields: post.fields,
      expiresAt: new Date(nowMs + ttl * 1000).toISOString(),
    };
  }

  private async loadOwnedSession(userId: string, uploadId: string): Promise<UploadSessionRecord> {
    if (!isValidFileId(uploadId)) throw AppError.notFound('Upload not found.');
    const session = await this.d.uploads.getSession(userId, uploadId);
    if (!session) throw AppError.notFound('Upload not found.');
    // Defence in depth: the stored key must be exactly the one this user may own.
    if (!isOwnedKey(this.d.config.s3.keyPrefix, userId, session.fileId, session.s3Key)) {
      throw AppError.notFound('Upload not found.');
    }
    return session;
  }

  async status(userId: string, uploadId: string) {
    const s = await this.loadOwnedSession(userId, uploadId);
    return {
      uploadId: s.uploadSessionId,
      fileId: s.fileId,
      status: s.status,
      expectedSizeBytes: s.expectedSizeBytes,
      expiresAt: s.expiresAt,
    };
  }

  async complete(userId: string, uploadId: string): Promise<FileRecord> {
    const session = await this.loadOwnedSession(userId, uploadId);

    if (session.status === 'COMPLETED') {
      const file = await this.d.metadata.getFile(userId, session.fileId);
      if (file?.uploadStatus === 'AVAILABLE') return file; // idempotent repeat
      throw new AppError(409, 'UPLOAD_NOT_ACTIVE', 'This upload is no longer active.');
    }
    if (session.status !== 'INITIATED') {
      throw new AppError(409, 'UPLOAD_NOT_ACTIVE', 'This upload is no longer active.');
    }

    const outcome = await this.verifyAndFinalize(session);
    switch (outcome.kind) {
      case 'available':
        await this.d.audit
          .record({
            userId,
            action: 'UPLOAD_COMPLETE',
            resourceId: session.fileId,
            result: 'SUCCESS',
          })
          .catch(() => undefined);
        return outcome.file;
      case 'not_received':
        if (this.now() > Date.parse(session.expiresAt)) {
          await this.releaseSession(session, 'EXPIRED');
          throw new AppError(409, 'UPLOAD_EXPIRED', 'The upload expired. Please try again.');
        }
        throw new AppError(409, 'UPLOAD_NOT_RECEIVED', 'The file has not been received yet.');
      case 'rejected':
        await this.d.audit
          .record({
            userId,
            action: 'UPLOAD_COMPLETE',
            resourceId: session.fileId,
            result: 'DENIED',
          })
          .catch(() => undefined);
        this.d.log?.('upload_rejected', { reason: outcome.reason });
        throw new AppError(
          422,
          'UPLOAD_VERIFICATION_FAILED',
          'The uploaded file could not be verified and was discarded.',
        );
    }
  }

  async abort(userId: string, uploadId: string): Promise<void> {
    const session = await this.loadOwnedSession(userId, uploadId);
    if (session.status !== 'INITIATED') return; // idempotent
    await this.releaseSession(session, 'ABORTED');
    await this.d.audit
      .record({ userId, action: 'UPLOAD_ABORT', resourceId: session.fileId, result: 'SUCCESS' })
      .catch(() => undefined);
  }

  /**
   * Verifies the stored object against everything that was reserved and finalizes it.
   * Rejected objects are deleted (own key only) and their reservation released.
   */
  private async verifyAndFinalize(session: UploadSessionRecord): Promise<UploadOutcome> {
    const file = await this.d.metadata.getFile(session.userId, session.fileId);
    if (!file || file.uploadStatus !== 'PENDING' || file.s3Key !== session.s3Key) {
      return { kind: 'rejected', reason: 'metadata_mismatch' };
    }

    const info = await this.d.storage.head(session.s3Key);
    if (!info) return { kind: 'not_received' };

    let reason: string | null = null;
    if (info.sizeBytes !== session.expectedSizeBytes) reason = 'size_mismatch';
    else if (!file.checksum || info.checksumSha256 !== file.checksum) reason = 'checksum_mismatch';
    else if (info.serverSideEncryption !== 'AES256') reason = 'encryption_missing';
    else {
      const ext = extensionOf(file.originalName);
      const rule = ext ? ruleForExtension(ext) : undefined;
      const head = await this.d.storage.readHead(session.s3Key, SIGNATURE_BYTES);
      if (!rule || !matchesSignature(rule, head)) reason = 'signature_mismatch';
    }

    if (reason) {
      await this.discardObject(session.s3Key);
      await this.releaseSession(session, 'FAILED');
      return { kind: 'rejected', reason };
    }

    const result = await this.d.uploads.finalize({
      file,
      session,
      actualSizeBytes: info.sizeBytes,
      versionId: info.versionId,
      nowIso: new Date(this.now()).toISOString(),
    });
    if (result === 'NOT_PENDING') {
      // A concurrent complete won the race: return its result if it succeeded.
      const current = await this.d.metadata.getFile(session.userId, session.fileId);
      if (current?.uploadStatus === 'AVAILABLE') return { kind: 'available', file: current };
      return { kind: 'rejected', reason: 'state_changed' };
    }
    return { kind: 'available', file: result };
  }

  private async discardObject(key: string): Promise<void> {
    try {
      await this.d.storage.delete(key);
    } catch (err) {
      // Left for reconciliation; never surfaces to the client.
      this.d.log?.('upload_discard_failed', { type: (err as Error)?.name });
    }
  }

  private async releaseSession(
    session: UploadSessionRecord,
    status: 'ABORTED' | 'EXPIRED' | 'FAILED',
  ) {
    const released = await this.d.uploads.release({
      session,
      status,
      nowIso: new Date(this.now()).toISOString(),
    });
    if (released && status === 'ABORTED') {
      // The browser may have finished uploading before cancelling.
      await this.discardObject(session.s3Key);
    }
    return released;
  }

  /**
   * Handles abandoned sessions for one user: if the object arrived but `complete` was never
   * called, it is verified and finalized; otherwise the reservation is released.
   */
  async sweepStale(userId: string): Promise<number> {
    const stale = await this.d.uploads.listStaleSessions(
      userId,
      new Date(this.now()).toISOString(),
      SWEEP_MAX,
    );
    let handled = 0;
    for (const session of stale) {
      if (!isOwnedKey(this.d.config.s3.keyPrefix, userId, session.fileId, session.s3Key)) continue;
      const outcome = await this.verifyAndFinalize(session);
      if (outcome.kind === 'not_received') await this.releaseSession(session, 'EXPIRED');
      handled++;
    }
    return handled;
  }
}
