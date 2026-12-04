/** Logical folder id for the drive root. */
export const ROOT_FOLDER_ID = 'ROOT';

export type FileCategory = 'photo' | 'video' | 'document' | 'other';

export type UploadStatus = 'PENDING' | 'AVAILABLE' | 'QUARANTINED' | 'FAILED' | 'DELETING';

export type UploadSessionStatus =
  'INITIATED' | 'UPLOADING' | 'COMPLETED' | 'ABORTED' | 'EXPIRED' | 'FAILED';

export interface UserProfile {
  userId: string;
  email: string | null;
  storageLimitBytes: number;
  storageUsedBytes: number;
  storageReservedBytes: number;
  /** Always storageUsedBytes + storageReservedBytes (conditions cannot do arithmetic). */
  allocatedBytes: number;
  photoBytes: number;
  videoBytes: number;
  documentBytes: number;
  otherBytes: number;
  trashBytes: number;
  createdAt: string;
  updatedAt: string;
}

export interface FileRecord {
  userId: string;
  fileId: string;
  /** ROOT_FOLDER_ID or a folder UUID. */
  folderId: string;
  originalName: string;
  displayName: string;
  nameLower: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  s3Key: string;
  s3VersionId?: string;
  /** Base64 SHA-256 of the object content, verified against S3. */
  checksum?: string;
  thumbnailKey?: string;
  /** A thumbnail upload authorised but not yet verified. */
  thumbnailPending?: { checksumSha256: string; sizeBytes: number; expiresAt: string };
  /**
   * Expiry of the most recently issued thumbnail upload policy. A new policy is refused until it
   * passes, so at most one (unrevocable) policy can exist at a time and verified thumbnail bytes
   * can never be replaced afterwards by a different, older policy.
   */
  thumbnailPolicyExpiresAt?: string;
  uploadStatus: UploadStatus;
  isStarred: boolean;
  durationSec?: number;
  width?: number;
  height?: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  /**
   * Set while in trash: the id of the item the user actually trashed. Equal to this item's own
   * id for a top-level trash entry; a folder's id for items trashed together with that folder.
   */
  trashRootId?: string;
  /** Optimistic-locking counter. */
  version: number;
}

export interface FolderRecord {
  userId: string;
  folderId: string;
  parentFolderId: string;
  name: string;
  nameLower: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  /** See FileRecord.trashRootId. */
  trashRootId?: string;
  version: number;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
  sizeBytes: number;
}

export interface UploadSessionRecord {
  uploadSessionId: string;
  userId: string;
  fileId: string;
  s3Key: string;
  /** POST = single presigned POST; MULTIPART = S3 multipart upload. */
  method?: 'POST' | 'MULTIPART';
  multipartUploadId?: string;
  expectedSizeBytes: number;
  partSizeBytes?: number;
  partCount?: number;
  uploadedParts: UploadedPart[];
  status: UploadSessionStatus;
  expiresAt: string;
  createdAt: string;
}

export type AuditAction =
  | 'LOGIN'
  | 'LOGOUT'
  | 'UPLOAD_INITIATE'
  | 'UPLOAD_COMPLETE'
  | 'UPLOAD_ABORT'
  | 'FILE_UPDATE'
  | 'FILE_TRASH'
  | 'FILE_RESTORE'
  | 'FILE_DELETE_PERMANENT'
  | 'FOLDER_CREATE'
  | 'FOLDER_UPDATE'
  | 'FOLDER_TRASH'
  | 'FOLDER_RESTORE'
  | 'FOLDER_DELETE_PERMANENT';

export interface AuditEvent {
  eventId: string;
  userId: string;
  action: AuditAction;
  /** An opaque id (fileId, folderId, uploadSessionId) or '-'. Never a file name. */
  resourceId: string;
  result: 'SUCCESS' | 'FAILURE' | 'DENIED';
  timestamp: string;
}

export interface SessionRecord {
  userId: string;
  email: string | null;
  createdAt: number;
  lastSeenAt: number;
  absoluteExpiresAt: number;
}
