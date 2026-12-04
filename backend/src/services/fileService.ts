import type { AppConfig } from '../config/env.ts';
import type { FileListQuery, MetadataStore } from '../repositories/metadataRepository.ts';
import type { FileCategory, FileRecord } from '../types/models.ts';
import { decodeCursor, encodeCursor } from '../utils/cursor.ts';
import { AppError } from '../utils/errors.ts';
import { isOwnedKey, thumbnailObjectKey } from '../utils/s3Keys.ts';
import { contentDisposition, extensionOf, ruleForExtension } from '../validators/fileTypes.ts';
import type { ObjectStorage } from './objectStorage.ts';

/** Client-facing file shape: no S3 keys, checksums, version ids or internal state. */
export interface FileDto {
  id: string;
  name: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
  isStarred: boolean;
  folderId: string;
  previewable: boolean;
  hasThumbnail: boolean;
  width?: number;
  height?: number;
  durationSec?: number;
}

/** Thumbnails are small WebP images generated in the browser (EXIF stripped by re-encoding). */
export const MAX_THUMBNAIL_BYTES = 512 * 1024;
const THUMBNAIL_UPLOAD_TTL_SECONDS = 120;

const isWebp = (head: Buffer) =>
  head.length >= 12 &&
  head.subarray(0, 4).toString('latin1') === 'RIFF' &&
  head.subarray(8, 12).toString('latin1') === 'WEBP';

export interface ThumbnailInput {
  sizeBytes: number;
  checksumSha256: string;
  width?: number;
  height?: number;
  durationSec?: number;
}

function isPreviewable(f: FileRecord): boolean {
  const ext = extensionOf(f.originalName);
  return Boolean(ext && ruleForExtension(ext)?.inline);
}

export function toFileDto(f: FileRecord): FileDto {
  return {
    id: f.fileId,
    name: f.displayName,
    mimeType: f.mimeType,
    category: f.category,
    sizeBytes: f.sizeBytes,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    isStarred: f.isStarred,
    folderId: f.folderId,
    previewable: isPreviewable(f),
    hasThumbnail: Boolean(f.thumbnailKey),
    ...(f.width ? { width: f.width } : {}),
    ...(f.height ? { height: f.height } : {}),
    ...(f.durationSec !== undefined ? { durationSec: f.durationSec } : {}),
  };
}

export interface FileServiceDeps {
  config: AppConfig;
  metadata: MetadataStore;
  storage: ObjectStorage;
  cursorKey: Buffer;
}

export class FileService {
  private readonly d: FileServiceDeps;

  constructor(deps: FileServiceDeps) {
    this.d = deps;
  }

  async list(userId: string, query: FileListQuery, cursor?: string) {
    const shape = JSON.stringify([
      query.sort,
      query.order,
      query.category ?? '',
      query.folderId,
      query.limit,
      query.from ?? '',
      query.to ?? '',
    ]);
    const startKey = decodeCursor(this.d.cursorKey, userId, shape, cursor);
    const page = await this.d.metadata.listFiles(userId, query, startKey);
    return {
      items: page.items.map(toFileDto),
      nextCursor: encodeCursor(this.d.cursorKey, userId, shape, page.lastKey),
    };
  }

  /** Owner-scoped lookup of a browsable file. Missing, foreign and non-AVAILABLE all → 404. */
  async getAvailable(userId: string, fileId: string): Promise<FileRecord> {
    const file = await this.d.metadata.getFile(userId, fileId);
    if (!file || file.uploadStatus !== 'AVAILABLE' || file.deletedAt) {
      throw AppError.notFound('File not found.');
    }
    if (!isOwnedKey(this.d.config.s3.keyPrefix, userId, file.fileId, file.s3Key)) {
      throw AppError.notFound('File not found.');
    }
    return file;
  }

  /*
   * Presigned GETs deliberately read the *current* object rather than pinning s3VersionId:
   * reading a specific version needs s3:GetObjectVersion, which the backend is not granted
   * (least privilege). Each key is a fresh server-generated UUID and the upload policy only
   * accepts the exact verified bytes, so the current object is the verified upload.
   * s3VersionId is still stored for future recovery / permanent-deletion workflows.
   */

  /** Short-lived inline URL for passive media/PDF only. Everything else must be downloaded. */
  async previewUrl(userId: string, fileId: string): Promise<string> {
    const file = await this.getAvailable(userId, fileId);
    if (!isPreviewable(file)) {
      throw new AppError(
        415,
        'PREVIEW_UNSUPPORTED',
        'Preview is not available for this file type.',
      );
    }
    const isStream = file.category === 'video' || file.mimeType.startsWith('audio/');
    return this.d.storage.presignGet({
      key: file.s3Key,
      contentType: file.mimeType,
      contentDisposition: contentDisposition('inline'),
      expiresInSeconds: isStream
        ? this.d.config.downloads.mediaUrlTtlSeconds
        : this.d.config.downloads.urlTtlSeconds,
    });
  }

  /** Short-lived attachment URL (always a download, never rendered). */
  async downloadUrl(userId: string, fileId: string): Promise<string> {
    const file = await this.getAvailable(userId, fileId);
    return this.d.storage.presignGet({
      key: file.s3Key,
      contentType: file.mimeType,
      contentDisposition: contentDisposition('attachment', file.displayName),
      expiresInSeconds: this.d.config.downloads.urlTtlSeconds,
    });
  }

  // ------------------------------------------------------------------ thumbnails

  /**
   * Authorises one thumbnail upload for a photo/video: a presigned POST pinned to the file's
   * fixed thumbnail key, image/webp, exact size (≤ 512 KB), SHA-256 and SSE-S3. Optional media
   * metadata (dimensions, duration) measured by the browser is stored with it.
   */
  async initiateThumbnail(userId: string, fileId: string, input: ThumbnailInput) {
    const file = await this.getAvailable(userId, fileId);
    if (file.category !== 'photo' && file.category !== 'video') {
      throw new AppError(
        415,
        'PREVIEW_UNSUPPORTED',
        'Thumbnails are only kept for photos and videos.',
      );
    }
    const key = thumbnailObjectKey(this.d.config.s3.keyPrefix, userId, fileId);
    const now = Date.now();
    if (file.thumbnailPolicyExpiresAt && Date.parse(file.thumbnailPolicyExpiresAt) > now) {
      throw new AppError(
        409,
        'CONFLICT',
        'A thumbnail upload for this file is already in progress. Try again shortly.',
      );
    }
    const policyExpiresAt = new Date(now + THUMBNAIL_UPLOAD_TTL_SECONDS * 1000).toISOString();
    const next: FileRecord = {
      ...file,
      thumbnailPolicyExpiresAt: policyExpiresAt,
      thumbnailPending: {
        checksumSha256: input.checksumSha256,
        sizeBytes: input.sizeBytes,
        expiresAt: policyExpiresAt,
      },
      ...(input.width ? { width: input.width } : {}),
      ...(input.height ? { height: input.height } : {}),
      ...(input.durationSec !== undefined ? { durationSec: input.durationSec } : {}),
      version: file.version + 1,
    };
    if ((await this.d.metadata.saveFile(next, file.version)) === 'CONFLICT') {
      throw new AppError(
        409,
        'CONFLICT',
        'This item was changed elsewhere. Refresh and try again.',
      );
    }
    return this.d.storage.presignPost({
      key,
      contentType: 'image/webp',
      sizeBytes: input.sizeBytes,
      checksumSha256: input.checksumSha256,
      expiresInSeconds: THUMBNAIL_UPLOAD_TTL_SECONDS,
    });
  }

  /** Verifies the uploaded thumbnail (size, SHA-256, SSE-S3, WebP signature) before using it. */
  async completeThumbnail(userId: string, fileId: string): Promise<FileDto> {
    const file = await this.getAvailable(userId, fileId);
    const pending = file.thumbnailPending;
    if (!pending) throw new AppError(409, 'UPLOAD_NOT_ACTIVE', 'No thumbnail upload is pending.');
    const key = thumbnailObjectKey(this.d.config.s3.keyPrefix, userId, fileId);
    const info = await this.d.storage.head(key);
    if (!info) {
      if (Date.now() <= Date.parse(pending.expiresAt)) {
        throw new AppError(409, 'UPLOAD_NOT_RECEIVED', 'The thumbnail has not been received yet.');
      }
    }
    const valid =
      info !== null &&
      info.sizeBytes === pending.sizeBytes &&
      info.sizeBytes <= MAX_THUMBNAIL_BYTES &&
      info.checksumSha256 === pending.checksumSha256 &&
      info.serverSideEncryption === 'AES256' &&
      isWebp(await this.d.storage.readHead(key, 16));

    // On failure the object is deleted, so any previous thumbnailKey would now point at nothing:
    // clear it too (the UI falls back to a placeholder).
    const { thumbnailPending: _p, thumbnailKey: _k, ...rest } = file;
    const next: FileRecord = {
      ...rest,
      ...(valid ? { thumbnailKey: key } : {}),
      version: file.version + 1,
    };
    if (!valid && info) await this.d.storage.delete(key).catch(() => undefined);
    if ((await this.d.metadata.saveFile(next, file.version)) === 'CONFLICT') {
      throw new AppError(
        409,
        'CONFLICT',
        'This item was changed elsewhere. Refresh and try again.',
      );
    }
    if (!valid) {
      throw new AppError(422, 'UPLOAD_VERIFICATION_FAILED', 'The thumbnail could not be verified.');
    }
    return toFileDto(next);
  }

  async thumbnailUrl(userId: string, fileId: string): Promise<string> {
    const file = await this.getAvailable(userId, fileId);
    if (
      !file.thumbnailKey ||
      !isOwnedKey(this.d.config.s3.keyPrefix, userId, fileId, file.thumbnailKey)
    ) {
      throw AppError.notFound('No thumbnail.');
    }
    return this.d.storage.presignGet({
      key: file.thumbnailKey,
      contentType: 'image/webp',
      contentDisposition: contentDisposition('inline'),
      expiresInSeconds: this.d.config.downloads.urlTtlSeconds,
    });
  }
}
