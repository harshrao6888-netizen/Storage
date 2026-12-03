import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Narrow S3 adapter. Callers pass keys that were built server-side (utils/s3Keys) and re-checked
 * with isOwnedKey; nothing here accepts client-supplied keys. Presigned URLs returned by this
 * module are bearer credentials: never log or persist them.
 */

export interface PresignedPostRequest {
  key: string;
  contentType: string;
  sizeBytes: number;
  checksumSha256: string;
  expiresInSeconds: number;
}

export interface PresignedPost {
  url: string;
  fields: Record<string, string>;
}

export interface StoredObjectInfo {
  sizeBytes: number;
  checksumSha256?: string;
  serverSideEncryption?: string;
  versionId?: string;
  contentType?: string;
}

export interface PresignGetRequest {
  key: string;
  versionId?: string;
  contentType: string;
  contentDisposition: string;
  expiresInSeconds: number;
}

export interface ObjectStorage {
  presignPost(req: PresignedPostRequest): Promise<PresignedPost>;
  /** Returns null when the object does not exist. */
  head(key: string): Promise<StoredObjectInfo | null>;
  /** Reads at most `bytes` leading bytes (ranged GET). */
  readHead(key: string, bytes: number): Promise<Buffer>;
  delete(key: string): Promise<void>;
  presignGet(req: PresignGetRequest): Promise<string>;
}

function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;
}

export class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(client: S3Client, bucket: string) {
    this.client = client;
    this.bucket = bucket;
  }

  async presignPost(req: PresignedPostRequest): Promise<PresignedPost> {
    const fields = {
      'Content-Type': req.contentType,
      'x-amz-server-side-encryption': 'AES256',
      'x-amz-checksum-algorithm': 'SHA256',
      'x-amz-checksum-sha256': req.checksumSha256,
    };
    const { url, fields: signed } = await createPresignedPost(this.client, {
      Bucket: this.bucket,
      Key: req.key,
      Fields: fields,
      Conditions: [
        // Exact byte count: the upload cannot be larger (or smaller) than what was reserved.
        ['content-length-range', req.sizeBytes, req.sizeBytes],
        { 'Content-Type': req.contentType },
        { 'x-amz-server-side-encryption': 'AES256' },
        { 'x-amz-checksum-algorithm': 'SHA256' },
        { 'x-amz-checksum-sha256': req.checksumSha256 },
      ],
      Expires: req.expiresInSeconds,
    });
    return { url, fields: signed };
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    try {
      const out = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key, ChecksumMode: 'ENABLED' }),
      );
      return {
        sizeBytes: Number(out.ContentLength ?? -1),
        checksumSha256: out.ChecksumSHA256,
        serverSideEncryption: out.ServerSideEncryption,
        versionId: out.VersionId,
        contentType: out.ContentType,
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async readHead(key: string, bytes: number): Promise<Buffer> {
    const out = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=0-${bytes - 1}` }),
    );
    if (!out.Body) return Buffer.alloc(0);
    const data = await out.Body.transformToByteArray();
    return Buffer.from(data.subarray(0, bytes));
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async presignGet(req: PresignGetRequest): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: req.key,
        VersionId: req.versionId,
        ResponseContentType: req.contentType,
        ResponseContentDisposition: req.contentDisposition,
        ResponseCacheControl: 'private, no-store, max-age=0',
      }),
      { expiresIn: req.expiresInSeconds },
    );
  }
}
