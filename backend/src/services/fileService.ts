import type { AppConfig } from '../config/env.ts';
import type { FileListQuery, MetadataStore } from '../repositories/metadataRepository.ts';
import type { FileCategory, FileRecord } from '../types/models.ts';
import { decodeCursor, encodeCursor } from '../utils/cursor.ts';
import { AppError } from '../utils/errors.ts';
import { isOwnedKey } from '../utils/s3Keys.ts';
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
}
