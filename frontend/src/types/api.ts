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
  allowed: UploadPolicyEntry[]
}

export interface InitiateUploadRequest {
  fileName: string
  sizeBytes: number
  mimeType: string
  /** Base64 (standard, padded) SHA-256 of the file bytes. */
  checksumSha256: string
  /** 'ROOT' or a folder uuid. */
  folderId?: string
}

export interface InitiateUploadResponse {
  uploadId: string
  fileId: string
  /** Presigned S3 POST endpoint. Used once, never stored. */
  url: string
  fields: Record<string, string>
  expiresAt: string
}

export interface CompleteUploadResponse {
  file: FileDto
}

export interface AbortUploadResponse {
  status: 'ABORTED'
}
