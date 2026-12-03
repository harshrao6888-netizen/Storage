import { useInfiniteQuery } from '@tanstack/react-query'
import { listFiles, type FileSort, type SortOrder } from '@/services/files'
import type { FileCategory } from '@/types/api'

export const filesQueryKey = ['files'] as const

export const DEFAULT_PAGE_SIZE = 50

export interface UseFilesOptions {
  sort?: FileSort
  order?: SortOrder
  category?: FileCategory
  limit?: number
}

export function useFiles({
  sort = 'date',
  order = 'desc',
  category,
  limit = DEFAULT_PAGE_SIZE,
}: UseFilesOptions = {}) {
  // Only date ordering is supported within a category.
  const effectiveSort: FileSort = category ? 'date' : sort
  return useInfiniteQuery({
    queryKey: [...filesQueryKey, 'list', { sort: effectiveSort, order, category, limit }],
    queryFn: ({ pageParam, signal }) =>
      listFiles({ sort: effectiveSort, order, category, limit, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  })
}
