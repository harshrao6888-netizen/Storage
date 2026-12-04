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
  // Required for single-request uploads (enforced by the service); omitted for multipart.
  checksumSha256: z.string().regex(SHA256_B64, 'Must be the base64 SHA-256 of the file').optional(),
  folderId: z
    .string()
    .refine((v) => v === ROOT_FOLDER_ID || UUID.test(v), 'Invalid folder id')
    .default(ROOT_FOLDER_ID),
});

/** Calendar day, YYYY-MM-DD (validated as a real date). */
const DAY = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (d) =>
      !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) &&
      new Date(`${d}T00:00:00Z`).toISOString().startsWith(d),
    'Invalid date',
  );

export const presignPartsSchema = z.strictObject({
  parts: z
    .array(
      z.strictObject({
        partNumber: z.number().int().min(1).max(10_000),
        checksumSha256: z.string().regex(SHA256_B64, 'Must be the base64 SHA-256 of the part'),
      }),
    )
    .min(1)
    .max(20),
});

export const thumbnailSchema = z.strictObject({
  sizeBytes: z
    .number()
    .int()
    .min(16)
    .max(512 * 1024),
  checksumSha256: z.string().regex(SHA256_B64, 'Must be the base64 SHA-256 of the thumbnail'),
  width: z.number().int().min(1).max(100_000).optional(),
  height: z.number().int().min(1).max(100_000).optional(),
  durationSec: z
    .number()
    .min(0)
    .max(7 * 24 * 3600)
    .optional(),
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
    from: DAY.optional(),
    to: DAY.optional(),
  })
  .refine((q) => !q.category || q.sort === 'date', {
    message: 'Category listings are ordered by date',
    path: ['sort'],
  })
  .refine((q) => (q.from === undefined) === (q.to === undefined), {
    message: 'Provide both from and to',
    path: ['from'],
  })
  .refine((q) => !q.from || (q.sort === 'date' && q.from <= q.to!), {
    message: 'Date filters need sort=date and from <= to',
    path: ['from'],
  });
