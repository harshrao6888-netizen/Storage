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
import type { ObjectStorage, StoredPart } from './objectStorage.ts';

export interface InitiateInput {
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  /** Whole-file SHA-256; required for single-request uploads, ignored for multipart. */
  checksumSha256?: string;
  folderId: string;
}

export type InitiateResult =
  | {
      uploadId: string;
      fileId: string;
      method: 'POST';
      url: string;
      fields: Record<string, string>;
      expiresAt: string;
    }
  | {
      uploadId: string;
      fileId: string;
      method: 'MULTIPART';
      partSizeBytes: number;
      partCount: number;
      expiresAt: string;
    };

export type UploadOutcome =
  | { kind: 'available'; file: FileRecord }
  | { kind: 'not_received' }
  | { kind: 'rejected'; reason: string };

/** Extra time after the presigned POST expires before a session counts as abandoned. */
const SESSION_GRACE_MS = 15 * 60_000;
const SWEEP_MAX = 10;
/** S3 hard limits. */
const S3_MAX_PARTS = 10_000;
const MIB = 1024 * 1024;
/** Parts that may be presigned in one request (URLs are requested just in time). */
export const MAX_PARTS_PER_PRESIGN = 20;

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

/** Part layout for a multipart upload (≤ 10,000 parts, whole MiB part sizes). */
export function planParts(sizeBytes: number, preferredPartSize: number) {
  const minForCount = Math.ceil(sizeBytes / S3_MAX_PARTS / MIB) * MIB;
  const partSizeBytes = Math.max(preferredPartSize, minForCount);
  return { partSizeBytes, partCount: Math.ceil(sizeBytes / partSizeBytes) };
}

/** Expected byte length of part n (1-based). */
export function expectedPartSize(session: UploadSessionRecord, partNumber: number): number {
  const size = session.partSizeBytes!;
  const count = session.partCount!;
  return partNumber < count ? size : session.expectedSizeBytes - size * (count - 1);
}

/**
 * Secure upload workflow (direct browser → S3).
 *
 * Small files: initiate → presigned POST pinned to key / exact size / type / SHA-256 / SSE-S3.
 * Large files: initiate → S3 multipart upload (SSE-S3, SHA-256 checksums) → parts presigned in
 * small batches, each pinned to its exact length and SHA-256 → complete verifies every part.
 * Either way: quota is reserved first, and nothing becomes visible before server verification.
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
      maxFileSizeBytes: this.d.config.uploads.maxFileSizeBytes,
      multipartThresholdBytes: this.d.config.uploads.maxSingleUploadBytes,
      allowed: allowlistSummary(),
    };
  }

  private audit(
    userId: string,
    action: 'UPLOAD_INITIATE' | 'UPLOAD_COMPLETE' | 'UPLOAD_ABORT',
    id: string,
    result: 'SUCCESS' | 'DENIED' = 'SUCCESS',
  ) {
    return this.d.audit.record({ userId, action, resourceId: id, result }).catch(() => undefined);
  }

  async initiate(userId: string, input: InitiateInput): Promise<InitiateResult> {
    const { uploads: limits } = this.d.config;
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
    if (input.sizeBytes > limits.maxFileSizeBytes) {
      throw new AppError(
        413,
        'FILE_TOO_LARGE',
        `Files larger than ${Math.floor(limits.maxFileSizeBytes / 1024 ** 3)} GB are not supported.`,
      );
    }
    const multipart = input.sizeBytes >= limits.maxSingleUploadBytes;
    if (!multipart && !input.checksumSha256) {
      throw new AppError(400, 'VALIDATION_FAILED', 'The request is invalid.', [
        { path: 'checksumSha256', message: 'Required for this file size' },
      ]);
    }
    if (input.folderId !== ROOT_FOLDER_ID) {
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
    const ttl = limits.uploadUrlTtlSeconds;
    // An S3 POST policy can be reused until it expires and cannot be revoked, so single-request
    // uploads get a much shorter window (the browser uploads immediately after initiating).
    const postTtl = Math.min(ttl, limits.postUrlTtlSeconds);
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
      ...(multipart ? {} : { checksum: input.checksumSha256 }),
      uploadStatus: 'PENDING',
      isStarred: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };

    if (!multipart) {
      const session: UploadSessionRecord = {
        uploadSessionId: uploadId,
        userId,
        fileId,
        s3Key,
        method: 'POST',
        expectedSizeBytes: input.sizeBytes,
        uploadedParts: [],
        status: 'INITIATED',
        expiresAt: new Date(nowMs + postTtl * 1000 + SESSION_GRACE_MS).toISOString(),
        createdAt: nowIso,
      };
      await this.reserveOrThrow(profile.storageLimitBytes, file, session);
      const post = await this.d.storage.presignPost({
        key: s3Key,
        contentType: type.mimeType,
        sizeBytes: input.sizeBytes,
        checksumSha256: input.checksumSha256!,
        expiresInSeconds: postTtl,
      });
      await this.audit(userId, 'UPLOAD_INITIATE', fileId);
      return {
        uploadId,
        fileId,
        method: 'POST',
        url: post.url,
        fields: post.fields,
        expiresAt: new Date(nowMs + postTtl * 1000).toISOString(),
      };
    }

    // Multipart: start the S3 upload first so the session can record its id; if the quota
    // reservation then fails, abort it immediately.
    const { partSizeBytes, partCount } = planParts(input.sizeBytes, limits.partSizeBytes);
    const multipartUploadId = await this.d.storage.createMultipart(s3Key, type.mimeType);
    const expiresAt = new Date(nowMs + limits.multipartSessionTtlMs).toISOString();
    const session: UploadSessionRecord = {
      uploadSessionId: uploadId,
      userId,
      fileId,
      s3Key,
      method: 'MULTIPART',
      multipartUploadId,
      expectedSizeBytes: input.sizeBytes,
      partSizeBytes,
      partCount,
      uploadedParts: [],
      status: 'INITIATED',
      expiresAt,
      createdAt: nowIso,
    };
    try {
      await this.reserveOrThrow(profile.storageLimitBytes, file, session);
    } catch (err) {
      await this.d.storage.abortMultipart(s3Key, multipartUploadId).catch(() => undefined);
      throw err;
    }
    await this.audit(userId, 'UPLOAD_INITIATE', fileId);
    return { uploadId, fileId, method: 'MULTIPART', partSizeBytes, partCount, expiresAt };
  }

  private async reserveOrThrow(limit: number, file: FileRecord, session: UploadSessionRecord) {
    const reserved = await this.d.uploads.reserve({ limitBytes: limit, file, session });
    if (reserved === 'QUOTA_EXCEEDED') {
      throw new AppError(413, 'QUOTA_EXCEEDED', 'Not enough storage space for this file.');
    }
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

  private isMultipart(s: UploadSessionRecord): boolean {
    return (
      s.method === 'MULTIPART' && Boolean(s.multipartUploadId && s.partCount && s.partSizeBytes)
    );
  }

  /** Presigns specific parts of an active multipart upload. */
  async presignParts(
    userId: string,
    uploadId: string,
    parts: { partNumber: number; checksumSha256: string }[],
  ) {
    const session = await this.loadOwnedSession(userId, uploadId);
    if (!this.isMultipart(session)) {
      throw new AppError(409, 'UPLOAD_NOT_ACTIVE', 'This upload does not use parts.');
    }
    if (session.status !== 'INITIATED' || this.now() > Date.parse(session.expiresAt)) {
      throw new AppError(409, 'UPLOAD_NOT_ACTIVE', 'This upload is no longer active.');
    }
    const seen = new Set<number>();
    for (const p of parts) {
      if (p.partNumber > session.partCount! || seen.has(p.partNumber)) {
        throw new AppError(400, 'VALIDATION_FAILED', 'The request is invalid.', [
          { path: 'parts', message: 'Part numbers must be unique and within the upload' },
        ]);
      }
      seen.add(p.partNumber);
    }
    const ttl = this.d.config.uploads.uploadUrlTtlSeconds;
    const signed = await Promise.all(
      parts.map(async (p) => ({
        partNumber: p.partNumber,
        ...(await this.d.storage.presignPart({
          key: session.s3Key,
          multipartUploadId: session.multipartUploadId!,
          partNumber: p.partNumber,
          checksumSha256: p.checksumSha256,
          contentLength: expectedPartSize(session, p.partNumber),
          expiresInSeconds: ttl,
        })),
      })),
    );
    return { parts: signed, expiresAt: new Date(this.now() + ttl * 1000).toISOString() };
  }

  async status(userId: string, uploadId: string) {
    const s = await this.loadOwnedSession(userId, uploadId);
    const base = {
      uploadId: s.uploadSessionId,
      fileId: s.fileId,
      status: s.status,
      method: this.isMultipart(s) ? ('MULTIPART' as const) : ('POST' as const),
      expectedSizeBytes: s.expectedSizeBytes,
      expiresAt: s.expiresAt,
    };
    if (!this.isMultipart(s)) return base;
    const parts =
      s.status === 'INITIATED'
        ? ((await this.d.storage.listParts(s.s3Key, s.multipartUploadId!)) ?? [])
        : [];
    return {
      ...base,
      partSizeBytes: s.partSizeBytes,
      partCount: s.partCount,
      uploadedParts: parts.map((p) => ({ partNumber: p.partNumber, sizeBytes: p.sizeBytes })),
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
        await this.audit(userId, 'UPLOAD_COMPLETE', session.fileId);
        return outcome.file;
      case 'not_received':
        if (this.now() > Date.parse(session.expiresAt)) {
          await this.releaseSession(session, 'EXPIRED');
          throw new AppError(409, 'UPLOAD_EXPIRED', 'The upload expired. Please try again.');
        }
        throw new AppError(409, 'UPLOAD_NOT_RECEIVED', 'The file has not been fully received yet.');
      case 'rejected':
        await this.audit(userId, 'UPLOAD_COMPLETE', session.fileId, 'DENIED');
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
    await this.audit(userId, 'UPLOAD_ABORT', session.fileId);
  }

  /**
   * For multipart: checks every part (count, numbering, exact sizes, SHA-256 present) and
   * completes the S3 upload. Returns 'not_received' while parts are missing.
   */
  private async assembleMultipart(
    session: UploadSessionRecord,
  ): Promise<'ok' | 'not_received' | string> {
    const parts = await this.d.storage.listParts(session.s3Key, session.multipartUploadId!);
    if (parts === null) {
      // Upload no longer exists: either a concurrent complete finished it, or it was aborted.
      return (await this.d.storage.head(session.s3Key)) ? 'ok' : 'multipart_missing';
    }
    const byNumber = new Map<number, StoredPart>(parts.map((p) => [p.partNumber, p]));
    if (
      parts.length > session.partCount! ||
      [...byNumber.keys()].some((n) => n < 1 || n > session.partCount!)
    ) {
      return 'unexpected_parts';
    }
    const ordered: StoredPart[] = [];
    for (let n = 1; n <= session.partCount!; n++) {
      const p = byNumber.get(n);
      if (!p) return 'not_received';
      if (p.sizeBytes !== expectedPartSize(session, n)) return 'part_size_mismatch';
      if (!p.checksumSha256) return 'part_checksum_missing';
      ordered.push(p);
    }
    await this.d.storage.completeMultipart(session.s3Key, session.multipartUploadId!, ordered);
    return 'ok';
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
    const multipart = this.isMultipart(session);

    if (multipart) {
      const assembled = await this.assembleMultipart(session);
      if (assembled === 'not_received') return { kind: 'not_received' };
      if (assembled !== 'ok') {
        await this.releaseSession(session, 'FAILED');
        return { kind: 'rejected', reason: assembled };
      }
    }

    const info = await this.d.storage.head(session.s3Key);
    if (!info) return { kind: 'not_received' };

    let reason: string | null = null;
    if (info.sizeBytes !== session.expectedSizeBytes) reason = 'size_mismatch';
    else if (multipart) {
      // Composite checksum "<base64>-<partCount>": every part was SHA-256 verified by S3.
      if (!info.checksumSha256?.endsWith(`-${session.partCount}`)) reason = 'checksum_missing';
    } else if (!file.checksum || info.checksumSha256 !== file.checksum)
      reason = 'checksum_mismatch';
    if (!reason && info.serverSideEncryption !== 'AES256') reason = 'encryption_missing';
    if (!reason) {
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

    const finalize = (target: FileRecord) =>
      this.d.uploads.finalize({
        file: target,
        session,
        actualSizeBytes: info.sizeBytes,
        versionId: info.versionId,
        nowIso: new Date(this.now()).toISOString(),
      });
    const verified = multipart ? { ...file, checksum: info.checksumSha256 } : file;
    let result = await finalize(verified);
    if (result === 'FOLDER_GONE') {
      // The destination folder was trashed/deleted while uploading: keep the verified file, but
      // place it in My Drive so it is never orphaned inside an unreachable folder.
      result = await finalize({ ...verified, folderId: ROOT_FOLDER_ID });
    }
    if (result === 'NOT_PENDING' || result === 'FOLDER_GONE') {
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
    if (this.isMultipart(session)) {
      // Stops further part uploads and frees stored parts (the lifecycle rule is a backstop).
      await this.d.storage
        .abortMultipart(session.s3Key, session.multipartUploadId!)
        .catch((err: unknown) =>
          this.d.log?.('multipart_abort_failed', { type: (err as Error)?.name }),
        );
    }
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

    // Post-window cleanup of released single-request uploads (see listCleanupSessions).
    const nowIso = new Date(this.now()).toISOString();
    const released = await this.d.uploads.listCleanupSessions(userId, nowIso, SWEEP_MAX);
    for (const session of released) {
      if (!isOwnedKey(this.d.config.s3.keyPrefix, userId, session.fileId, session.s3Key)) continue;
      const file = await this.d.metadata.getFile(userId, session.fileId);
      if (!file || file.uploadStatus !== 'AVAILABLE') {
        if (await this.d.storage.head(session.s3Key)) {
          await this.discardObject(session.s3Key);
          this.d.log?.('released_upload_object_removed', {});
        }
      }
      await this.d.uploads.markCleaned(userId, session.uploadSessionId, nowIso);
      handled++;
    }
    return handled;
  }
}
