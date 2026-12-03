import { randomUUID } from 'node:crypto';

/**
 * Server-side S3 object key construction.
 *
 * Keys are derived ONLY from the authenticated user's id and a server-generated UUID.
 * Original file names never become part of a key, and clients can never supply a key.
 *
 *   {prefix}users/{userId}/originals/{fileId}
 *   {prefix}users/{userId}/thumbnails/{fileId}.webp
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Cognito `sub` values are UUIDs; allow a conservative identifier alphabet for future IdPs.
const USER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{7,127}$/;
const PREFIX_PATTERN = /^([a-z0-9][a-z0-9-]{0,30}\/)?$/;

export class InvalidKeyComponentError extends Error {
  constructor(component: string) {
    super(`Invalid S3 key component: ${component}`);
    this.name = 'InvalidKeyComponentError';
  }
}

export function newFileId(): string {
  return randomUUID();
}

export function isValidFileId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function isValidUserId(value: unknown): value is string {
  return typeof value === 'string' && USER_ID_PATTERN.test(value);
}

function assertParts(prefix: string, userId: string, fileId: string): void {
  if (!PREFIX_PATTERN.test(prefix)) throw new InvalidKeyComponentError('prefix');
  if (!isValidUserId(userId)) throw new InvalidKeyComponentError('userId');
  if (!isValidFileId(fileId)) throw new InvalidKeyComponentError('fileId');
}

export function userRootPrefix(prefix: string, userId: string): string {
  if (!PREFIX_PATTERN.test(prefix)) throw new InvalidKeyComponentError('prefix');
  if (!isValidUserId(userId)) throw new InvalidKeyComponentError('userId');
  return `${prefix}users/${userId}/`;
}

export function originalObjectKey(prefix: string, userId: string, fileId: string): string {
  assertParts(prefix, userId, fileId);
  return `${prefix}users/${userId}/originals/${fileId}`;
}

export function thumbnailObjectKey(prefix: string, userId: string, fileId: string): string {
  assertParts(prefix, userId, fileId);
  return `${prefix}users/${userId}/thumbnails/${fileId}.webp`;
}

/**
 * True only if `key` is exactly one of the keys this user is allowed to own for `fileId`.
 * Used to re-verify stored keys before any S3 operation (defence in depth against tampered
 * metadata).
 */
export function isOwnedKey(prefix: string, userId: string, fileId: string, key: string): boolean {
  try {
    return (
      key === originalObjectKey(prefix, userId, fileId) ||
      key === thumbnailObjectKey(prefix, userId, fileId)
    );
  } catch {
    return false;
  }
}
