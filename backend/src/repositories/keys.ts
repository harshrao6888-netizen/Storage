import type { FileRecord, FolderRecord } from '../types/models.ts';
import { ROOT_FOLDER_ID } from '../types/models.ts';
import { isValidFileId, isValidUserId } from '../utils/s3Keys.ts';

/**
 * DynamoDB single-table key construction. See docs/DATABASE_DESIGN.md.
 *
 * Every user-owned item lives in partition `USER#{userId}`, where userId ALWAYS comes from the
 * verified session. Because the partition is derived from the caller's identity, a request can
 * never address another user's item, even with a guessed id (IDOR-safe by construction).
 */

export class InvalidIdentifierError extends Error {
  constructor(kind: string) {
    super(`Invalid identifier: ${kind}`);
    this.name = 'InvalidIdentifierError';
  }
}

const SESSION_HASH_PATTERN = /^[0-9a-f]{64}$/;

function assertUser(userId: string): void {
  if (!isValidUserId(userId)) throw new InvalidIdentifierError('userId');
}
function assertUuid(id: string, kind: string): void {
  if (!isValidFileId(id)) throw new InvalidIdentifierError(kind);
}
function assertFolderRef(id: string): void {
  if (id !== ROOT_FOLDER_ID) assertUuid(id, 'folderId');
}

export const PROFILE_SK = 'PROFILE';
export const SESSION_SK = 'SESSION';

export const keys = {
  profile(userId: string) {
    assertUser(userId);
    return { PK: `USER#${userId}`, SK: PROFILE_SK };
  },
  file(userId: string, fileId: string) {
    assertUser(userId);
    assertUuid(fileId, 'fileId');
    return { PK: `USER#${userId}`, SK: `FILE#${fileId}` };
  },
  folder(userId: string, folderId: string) {
    assertUser(userId);
    assertUuid(folderId, 'folderId');
    return { PK: `USER#${userId}`, SK: `FOLDER#${folderId}` };
  },
  upload(userId: string, uploadSessionId: string) {
    assertUser(userId);
    assertUuid(uploadSessionId, 'uploadSessionId');
    return { PK: `USER#${userId}`, SK: `UPLOAD#${uploadSessionId}` };
  },
  audit(userId: string, timestamp: string, eventId: string) {
    assertUser(userId);
    return { PK: `USER#${userId}#AUDIT`, SK: `${timestamp}#${eventId}` };
  },
  session(sessionIdHash: string) {
    if (!SESSION_HASH_PATTERN.test(sessionIdHash)) throw new InvalidIdentifierError('session');
    return { PK: `SESSION#${sessionIdHash}`, SK: SESSION_SK };
  },
};

/** Every GSI key attribute. Used to REMOVE stale index entries when an item changes state. */
export const INDEX_ATTRIBUTES = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [`GSI${n}PK`, `GSI${n}SK`]);

/** Fixed-width size so lexicographic order equals numeric order (max ~9.9 PB). */
export function padSize(bytes: number): string {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new InvalidIdentifierError('sizeBytes');
  return bytes.toString().padStart(16, '0');
}

/**
 * Trash index (GSI8). Top-level trash entries share `USER#u#TRASH` (the Trash view). Items
 * trashed together with a folder are grouped under `USER#u#TRASHROOT#{folderId}` so restore /
 * permanent delete can find them without scanning, and they never clutter the Trash view.
 */
function trashIndex(u: string, id: string, deletedAt: string, trashRootId?: string) {
  const root = trashRootId ?? id;
  if (root !== id) assertUuid(root, 'trashRootId');
  return {
    GSI8PK: root === id ? `${u}#TRASH` : `${u}#TRASHROOT#${root}`,
    GSI8SK: `${deletedAt}#${id}`,
  };
}

/**
 * Sparse GSI attributes for a file. Only AVAILABLE files are browsable; trashed files appear
 * only in the trash index; PENDING / QUARANTINED / FAILED / DELETING files appear nowhere.
 */
export function fileIndexAttributes(f: FileRecord): Record<string, string> {
  assertUser(f.userId);
  assertUuid(f.fileId, 'fileId');
  assertFolderRef(f.folderId);
  if (f.uploadStatus !== 'AVAILABLE') return {};

  const u = `USER#${f.userId}`;
  if (f.deletedAt) return trashIndex(u, f.fileId, f.deletedAt, f.trashRootId);
  const parent = `${u}#PARENT#${f.folderId}`;
  const attrs: Record<string, string> = {
    GSI1PK: parent,
    GSI1SK: `F#${f.nameLower}#${f.fileId}`,
    GSI2PK: parent,
    GSI2SK: `F#${f.createdAt}#${f.fileId}`,
    GSI3PK: parent,
    GSI3SK: `${padSize(f.sizeBytes)}#${f.fileId}`,
    GSI4PK: `${u}#CAT#${f.category}`,
    GSI4SK: `${f.createdAt}#${f.fileId}`,
    GSI5PK: `${u}#ALL`,
    GSI5SK: `${f.updatedAt}#${f.fileId}`,
    GSI6PK: `${u}#NAME`,
    GSI6SK: `F#${f.nameLower}#${f.fileId}`,
  };
  if (f.isStarred) {
    attrs.GSI7PK = `${u}#STARRED`;
    attrs.GSI7SK = `${f.updatedAt}#${f.fileId}`;
  }
  return attrs;
}

/** Sparse GSI attributes for a folder ("D#" sorts before "F#": folders first). */
export function folderIndexAttributes(f: FolderRecord): Record<string, string> {
  assertUser(f.userId);
  assertUuid(f.folderId, 'folderId');
  assertFolderRef(f.parentFolderId);

  const u = `USER#${f.userId}`;
  if (f.deletedAt) return trashIndex(u, f.folderId, f.deletedAt, f.trashRootId);
  const parent = `${u}#PARENT#${f.parentFolderId}`;
  return {
    GSI1PK: parent,
    GSI1SK: `D#${f.nameLower}#${f.folderId}`,
    GSI2PK: parent,
    GSI2SK: `D#${f.createdAt}#${f.folderId}`,
    GSI6PK: `${u}#NAME`,
    GSI6SK: `D#${f.nameLower}#${f.folderId}`,
  };
}
