import { API_BASE, apiFetch, apiFetchWithMeta } from '@/services/api'
import type {
  FileCategory,
  FileDto,
  ListMeta,
  ThumbnailUploadRequest,
  ThumbnailUploadResponse,
} from '@/types/api'

export type FileSort = 'name' | 'date' | 'size'
export type SortOrder = 'asc' | 'desc'

export interface ListFilesParams {
  sort: FileSort
  order: SortOrder
  category?: FileCategory
  limit?: number
  cursor?: string
  /** YYYY-MM-DD, inclusive. Only honoured with date sort or a category. */
  from?: string
  /** YYYY-MM-DD, inclusive. */
  to?: string
}

export interface FilesPage {
  files: FileDto[]
  nextCursor?: string
}

export async function listFiles(params: ListFilesParams, signal?: AbortSignal): Promise<FilesPage> {
  const query = new URLSearchParams()
  // The API only supports date ordering inside a category.
  query.set('sort', params.category ? 'date' : params.sort)
  query.set('order', params.order)
  if (params.category) query.set('category', params.category)
  if (params.limit) query.set('limit', String(params.limit))
  if (params.cursor) query.set('cursor', params.cursor)
  if (params.from) query.set('from', params.from)
  if (params.to) query.set('to', params.to)
  return fetchFilesPage(`/files?${query}`, signal)
}

export function cursorFrom(meta: ListMeta): string | undefined {
  return typeof meta.nextCursor === 'string' && meta.nextCursor ? meta.nextCursor : undefined
}

async function fetchFilesPage(path: string, signal?: AbortSignal): Promise<FilesPage> {
  const { data, meta } = await apiFetchWithMeta<FileDto[], ListMeta>(path, {
    method: 'GET',
    signal,
  })
  return { files: Array.isArray(data) ? data : [], nextCursor: cursorFrom(meta) }
}

export interface PageParams {
  limit?: number
  cursor?: string
}

export function pageQuery({ limit, cursor }: PageParams): URLSearchParams {
  const query = new URLSearchParams()
  if (limit) query.set('limit', String(limit))
  if (cursor) query.set('cursor', cursor)
  return query
}

/** Recently uploaded or modified files, newest first. */
export function listRecent(params: PageParams, signal?: AbortSignal): Promise<FilesPage> {
  return fetchFilesPage(`/recent?${pageQuery(params)}`, signal)
}

export function listStarred(params: PageParams, signal?: AbortSignal): Promise<FilesPage> {
  return fetchFilesPage(`/starred?${pageQuery(params)}`, signal)
}

export interface UpdateFileBody {
  name?: string
  folderId?: string
  isStarred?: boolean
}

export function updateFile(id: string, body: UpdateFileBody): Promise<FileDto> {
  return apiFetch<FileDto>(`/files/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

/** Soft delete: moves the file to trash. */
export function trashFile(id: string): Promise<{ trashed: true }> {
  return apiFetch<{ trashed: true }>(`/files/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function getFile(id: string, signal?: AbortSignal): Promise<FileDto> {
  return apiFetch<FileDto>(`/files/${encodeURIComponent(id)}`, { method: 'GET', signal })
}

/**
 * Same-origin endpoint that redirects to a short-lived inline URL. Use it
 * directly as a media `src` / link `href`; never fetch it or keep the target.
 */
export function filePreviewUrl(id: string): string {
  return `${API_BASE}/files/${encodeURIComponent(id)}/preview`
}

/** Same-origin endpoint that redirects to an attachment download. Navigate to it. */
export function fileDownloadUrl(id: string): string {
  return `${API_BASE}/files/${encodeURIComponent(id)}/download`
}

/**
 * Same-origin endpoint that redirects to a short-lived thumbnail URL (404 when
 * there is none). Use directly as an `<img src>`; never fetch or store it.
 */
export function fileThumbnailUrl(id: string): string {
  return `${API_BASE}/files/${encodeURIComponent(id)}/thumbnail`
}

/** Ask for a presigned POST to upload a browser-generated WebP thumbnail. */
export function requestThumbnailUpload(
  id: string,
  body: ThumbnailUploadRequest,
  signal?: AbortSignal,
): Promise<ThumbnailUploadResponse> {
  return apiFetch<ThumbnailUploadResponse>(`/files/${encodeURIComponent(id)}/thumbnail`, {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  })
}

export function completeThumbnail(id: string, signal?: AbortSignal): Promise<FileDto> {
  return apiFetch<FileDto>(`/files/${encodeURIComponent(id)}/thumbnail/complete`, {
    method: 'POST',
    body: '{}',
    signal,
  })
}
