import { z } from 'zod';
import { ROOT_FOLDER_ID } from '../types/models.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const folderRef = z
  .string()
  .refine((v) => v === ROOT_FOLDER_ID || UUID.test(v), 'Invalid folder id');
const name = z.string().min(1).max(1024);
const limit = z.coerce.number().int().min(1).max(100).default(50);
const cursor = z.string().min(1).max(2048).optional();

/** All bodies are strict: unknown fields (userId, keys, status, deletedAt, …) are rejected. */
export const createFolderSchema = z.strictObject({
  name,
  parentId: folderRef.default(ROOT_FOLDER_ID),
});

export const updateFolderSchema = z
  .strictObject({ name: name.optional(), parentId: folderRef.optional() })
  .refine((b) => b.name !== undefined || b.parentId !== undefined, 'Nothing to update');

export const updateFileSchema = z
  .strictObject({
    name: name.optional(),
    folderId: folderRef.optional(),
    isStarred: z.boolean().optional(),
  })
  .refine(
    (b) => b.name !== undefined || b.folderId !== undefined || b.isStarred !== undefined,
    'Nothing to update',
  );

export const contentsQuerySchema = z.strictObject({
  sort: z.enum(['name', 'date', 'size']).default('name'),
  order: z.enum(['asc', 'desc']).default('asc'),
  limit,
  cursor,
});

export const listFoldersQuerySchema = z.strictObject({
  parentId: folderRef.default(ROOT_FOLDER_ID),
});

export const pageQuerySchema = z.strictObject({ limit, cursor });

export const searchQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(100),
  category: z.enum(['photo', 'video', 'document', 'other']).optional(),
  limit,
  cursor,
});

/** Permanent deletion requires an explicit confirmation flag in the body. */
export const permanentDeleteSchema = z.strictObject({ confirm: z.literal(true) });
