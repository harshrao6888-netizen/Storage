import { useInfiniteQuery } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import {
  listFiles,
  listRecent,
  listStarred,
  type FileSort,
  type FilesPage,
  type SortOrder,
} from '@/services/files'
import type { FileCategory } from '@/types/api'

export const filesQueryKey = queryKeys.files

export const DEFAULT_PAGE_SIZE = 50

/** Where a flat file listing comes from. */
export type FileSource = 'files' | 'recent' | 'starred'

export interface UseFilesOptions {
  source?: FileSource
  sort?: FileSort
  order?: SortOrder
  category?: FileCategory
  limit?: number
}

export function useFiles({
  source = 'files',
  sort = 'date',
  order = 'desc',
  category,
  limit = DEFAULT_PAGE_SIZE,
}: UseFilesOptions = {}) {
  // Only date ordering is supported within a category.
  const effectiveSort: FileSort = category ? 'date' : sort
  const queryKey =
    source === 'recent'
      ? [...queryKeys.recent, { limit }]
      : source === 'starred'
        ? [...queryKeys.starred, { limit }]
        : [...queryKeys.files, 'list', { sort: effectiveSort, order, category, limit }]
  return useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }): Promise<FilesPage> => {
      if (source === 'recent') return listRecent({ limit, cursor: pageParam }, signal)
      if (source === 'starred') return listStarred({ limit, cursor: pageParam }, signal)
      return listFiles({ sort: effectiveSort, order, category, limit, cursor: pageParam }, signal)
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  })
}
