import { z } from 'zod';
import { ROOT_FOLDER_ID } from '../types/models.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Standard base64 of a 32-byte SHA-256 digest (43 chars + "="). */
const SHA256_B64 = /^[A-Za-z0-9+/]{43}=$/;
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

/**
 * strictObject: unknown fields are rejected (mass-assignment protection). Notably there is no
 * way to pass a userId, S3 key, status, or category: those are always derived server-side.
 */
export const initiateUploadSchema = z.strictObject({
  fileName: z.string().min(1).max(1024),
  sizeBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  mimeType: z
    .string()
    .max(255)
    .refine((v) => v === '' || MIME.test(v.toLowerCase()), 'Invalid MIME type'),
  checksumSha256: z.string().regex(SHA256_B64, 'Must be the base64 SHA-256 of the file'),
  folderId: z
    .string()
    .refine((v) => v === ROOT_FOLDER_ID || UUID.test(v), 'Invalid folder id')
    .default(ROOT_FOLDER_ID),
});

export const emptyBodySchema = z.strictObject({});

export const listFilesQuerySchema = z
  .strictObject({
    sort: z.enum(['name', 'date', 'size']).default('date'),
    order: z.enum(['asc', 'desc']).default('desc'),
    category: z.enum(['photo', 'video', 'document', 'other']).optional(),
    folderId: z
      .string()
      .refine((v) => v === ROOT_FOLDER_ID || UUID.test(v), 'Invalid folder id')
      .default(ROOT_FOLDER_ID),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(2048).optional(),
  })
  .refine((q) => !q.category || q.sort === 'date', {
    message: 'Category listings are ordered by date',
    path: ['sort'],
  });
