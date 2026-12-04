export interface ApiErrorBody {
  code: string
  message: string
  requestId?: string
}

export interface ApiSuccessEnvelope<T> {
  data: T
}

export interface ApiErrorEnvelope {
  error: ApiErrorBody
}

export interface HealthStatus {
  status: 'ok'
}

export interface SessionUser {
  email: string | null
}

/** Raw `/auth/session` payload. The CSRF token is moved into memory by the API layer. */
export interface SessionResponse {
  user: SessionUser
  csrfToken: string
  expiresAt: string
  idleTimeoutSeconds: number
}

export interface LogoutResponse {
  logoutUrl: string
}

export interface StorageBreakdown {
  photoBytes: number
  videoBytes: number
  documentBytes: number
  otherBytes: number
  trashBytes: number
}

export interface StorageUsage {
  limitBytes: number
  usedBytes: number
  reservedBytes: number
  availableBytes: number
  breakdown: StorageBreakdown
}

export type FileCategory = 'photo' | 'video' | 'document' | 'other'

export interface FileDto {
  id: string
  name: string
  mimeType: string
  category: FileCategory
  sizeBytes: number
  createdAt: string
  updatedAt: string
  isStarred: boolean
  folderId: string
  previewable: boolean
  /** A browser-generated WebP thumbnail exists (`GET /files/:id/thumbnail`). */
  hasThumbnail: boolean
  /** Pixel dimensions of the original, when known. */
  width?: number
  height?: number
  /** Video duration in seconds, when known. */
  durationSec?: number
}

export interface ListMeta {
  nextCursor?: string
}

/** 'ROOT' or a folder uuid. */
export type FolderId = string

export const ROOT_FOLDER_ID = 'ROOT'

export interface FolderDto {
  id: string
  name: string
  parentId: FolderId
  createdAt: string
  updatedAt: string
}

export interface Breadcrumb {
  id: string
  name: string
}

export interface FolderContents {
  /** Null for ROOT. */
  folder: FolderDto | null
  /** Ancestors from the top to the current folder (root excluded). */
  breadcrumbs: Breadcrumb[]
  /** All subfolders; only on the first page. */
  folders: FolderDto[]
  files: FileDto[]
}

export interface TrashItemDto {
  type: 'file' | 'folder'
  id: string
  name: string
  deletedAt: string
  originalParentId: FolderId
  sizeBytes?: number
  mimeType?: string
  category?: FileCategory
}

export interface RestoreResult {
  type: 'file' | 'folder'
  restoredTo: FolderId
}

export interface PermanentDeleteResult {
  deletedFiles: number
  deletedFolders: number
  versionsRetained: boolean
}

export type SearchResultDto = ({ type: 'file' } & FileDto) | ({ type: 'folder' } & FolderDto)

export interface UploadPolicyEntry {
  extension: string
  mimeTypes: string[]
  category: FileCategory
}

export interface UploadPolicy {
  maxFileSizeBytes: number
  /** Files of at least this size use S3 multipart upload. */
  multipartThresholdBytes: number
  allowed: UploadPolicyEntry[]
}

export interface InitiateUploadRequest {
  fileName: string
  sizeBytes: number
  mimeType: string
  /**
   * Base64 (standard, padded) SHA-256 of the file bytes. Required below the
   * multipart threshold; omitted for multipart uploads (each part carries its own).
   */
  checksumSha256?: string
  /** 'ROOT' or a folder uuid. */
  folderId?: string
}

export interface InitiatePostUploadResponse {
  uploadId: string
  fileId: string
  method: 'POST'
  /** Presigned S3 POST endpoint. Used once, never stored. */
  url: string
  fields: Record<string, string>
  expiresAt: string
}

export interface InitiateMultipartUploadResponse {
  uploadId: string
  fileId: string
  method: 'MULTIPART'
  partSizeBytes: number
  partCount: number
  expiresAt: string
}

export type InitiateUploadResponse = InitiatePostUploadResponse | InitiateMultipartUploadResponse

export interface PresignPartRequest {
  /** 1-based. */
  partNumber: number
  /** Base64 SHA-256 of this part's bytes. */
  checksumSha256: string
}

export interface PresignedPart {
  partNumber: number
  /** Presigned S3 PUT URL. Used once, never stored or logged. */
  url: string
  /** Headers that must be sent exactly as given (they include the checksum). */
  headers: Record<string, string>
}

export interface PresignPartsResponse {
  parts: PresignedPart[]
  expiresAt: string
}

export interface UploadedPartInfo {
  partNumber: number
  sizeBytes: number
}

export interface UploadStatusResponse {
  uploadId: string
  fileId: string
  status: string
  method: 'POST' | 'MULTIPART'
  expectedSizeBytes: number
  expiresAt: string
  partSizeBytes?: number
  partCount?: number
  uploadedParts?: UploadedPartInfo[]
}

export interface CompleteUploadResponse {
  file: FileDto
}

export interface AbortUploadResponse {
  status: 'ABORTED'
}

export interface ThumbnailUploadRequest {
  /** At most 512 KiB. */
  sizeBytes: number
  checksumSha256: string
  width?: number
  height?: number
  durationSec?: number
}

export interface ThumbnailUploadResponse {
  /** Presigned S3 POST endpoint. Used once, never stored. */
  url: string
  fields: Record<string, string>
}
