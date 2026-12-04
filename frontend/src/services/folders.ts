import { apiFetch, apiFetchWithMeta } from '@/services/api'
import { cursorFrom, type FileSort, type SortOrder } from '@/services/files'
import type { FolderContents, FolderDto, ListMeta } from '@/types/api'

export interface FolderContentsParams {
  sort?: FileSort
  order?: SortOrder
  limit?: number
  cursor?: string
}

export interface FolderContentsPage extends FolderContents {
  nextCursor?: string
}

export async function getFolderContents(
  folderId: string,
  { sort, order, limit, cursor }: FolderContentsParams = {},
  signal?: AbortSignal,
): Promise<FolderContentsPage> {
  const query = new URLSearchParams()
  if (sort) query.set('sort', sort)
  if (order) query.set('order', order)
  if (limit) query.set('limit', String(limit))
  if (cursor) query.set('cursor', cursor)
  const { data, meta } = await apiFetchWithMeta<FolderContents, ListMeta>(
    `/folders/${encodeURIComponent(folderId)}/contents?${query}`,
    { method: 'GET', signal },
  )
  return {
    folder: data?.folder ?? null,
    breadcrumbs: Array.isArray(data?.breadcrumbs) ? data.breadcrumbs : [],
    folders: Array.isArray(data?.folders) ? data.folders : [],
    files: Array.isArray(data?.files) ? data.files : [],
    nextCursor: cursorFrom(meta),
  }
}

export function createFolder(body: { name: string; parentId: string }): Promise<FolderDto> {
  return apiFetch<FolderDto>('/folders', { method: 'POST', body: JSON.stringify(body) })
}

export function updateFolder(
  id: string,
  body: { name?: string; parentId?: string },
): Promise<FolderDto> {
  return apiFetch<FolderDto>(`/folders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

/** Moves the folder and everything inside it to trash. */
export function trashFolder(id: string): Promise<{ trashed: true }> {
  return apiFetch<{ trashed: true }>(`/folders/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
