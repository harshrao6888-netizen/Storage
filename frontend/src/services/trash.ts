import { apiFetch, apiFetchWithMeta } from '@/services/api'
import { cursorFrom, pageQuery, type PageParams } from '@/services/files'
import type { ListMeta, PermanentDeleteResult, RestoreResult, TrashItemDto } from '@/types/api'

export interface TrashPage {
  items: TrashItemDto[]
  nextCursor?: string
}

export async function listTrash(params: PageParams, signal?: AbortSignal): Promise<TrashPage> {
  const { data, meta } = await apiFetchWithMeta<TrashItemDto[], ListMeta>(
    `/trash?${pageQuery(params)}`,
    { method: 'GET', signal },
  )
  return { items: Array.isArray(data) ? data : [], nextCursor: cursorFrom(meta) }
}

export function restoreFromTrash(id: string): Promise<RestoreResult> {
  return apiFetch<RestoreResult>(`/trash/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
    body: '{}',
  })
}

export function deleteForever(id: string): Promise<PermanentDeleteResult> {
  return apiFetch<PermanentDeleteResult>(`/trash/${encodeURIComponent(id)}/permanent`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm: true }),
  })
}
