import { apiFetchWithMeta } from '@/services/api'
import { cursorFrom } from '@/services/files'
import type { FileCategory, ListMeta, SearchResultDto } from '@/types/api'

export const SEARCH_MAX_LENGTH = 100

export interface SearchParams {
  q: string
  category?: FileCategory
  limit?: number
  cursor?: string
}

export interface SearchPage {
  results: SearchResultDto[]
  nextCursor?: string
}

export async function search(
  { q, category, limit, cursor }: SearchParams,
  signal?: AbortSignal,
): Promise<SearchPage> {
  const query = new URLSearchParams({ q })
  if (category) query.set('category', category)
  if (limit) query.set('limit', String(limit))
  if (cursor) query.set('cursor', cursor)
  const { data, meta } = await apiFetchWithMeta<SearchResultDto[], ListMeta>(`/search?${query}`, {
    method: 'GET',
    signal,
  })
  return { results: Array.isArray(data) ? data : [], nextCursor: cursorFrom(meta) }
}
