import { API_BASE, apiFetch, apiFetchWithMeta } from '@/services/api'
import type { FileCategory, FileDto, ListMeta } from '@/types/api'

export type FileSort = 'name' | 'date' | 'size'
export type SortOrder = 'asc' | 'desc'

export interface ListFilesParams {
  sort: FileSort
  order: SortOrder
  category?: FileCategory
  limit?: number
  cursor?: string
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
  const { data, meta } = await apiFetchWithMeta<FileDto[], ListMeta>(`/files?${query}`, {
    method: 'GET',
    signal,
  })
  const nextCursor =
    typeof meta.nextCursor === 'string' && meta.nextCursor ? meta.nextCursor : undefined
  return { files: Array.isArray(data) ? data : [], nextCursor }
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
