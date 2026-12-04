import { useInfiniteQuery } from '@tanstack/react-query'
import { Search, SearchX } from 'lucide-react'
import { useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { ItemBrowser } from '@/features/drive/ItemBrowser'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { search, SEARCH_MAX_LENGTH } from '@/services/search'
import type { FileCategory, FileDto, FolderDto } from '@/types/api'

const CATEGORY_FILTERS: { value: FileCategory | undefined; label: string }[] = [
  { value: undefined, label: 'All' },
  { value: 'photo', label: 'Photos' },
  { value: 'video', label: 'Videos' },
  { value: 'document', label: 'Documents' },
  { value: 'other', label: 'Other' },
]

function parseCategory(value: string | null): FileCategory | undefined {
  return value === 'photo' || value === 'video' || value === 'document' || value === 'other'
    ? value
    : undefined
}

const PAGE_SIZE = 50

export function SearchPage() {
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') ?? '').trim().slice(0, SEARCH_MAX_LENGTH)
  const category = parseCategory(params.get('category'))

  const query = useInfiniteQuery({
    queryKey: queryKeys.searchResults(q, category),
    queryFn: ({ pageParam, signal }) =>
      search({ q, category, limit: PAGE_SIZE, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: q.length > 0,
  })

  const { folders, files } = useMemo(() => {
    const folders: FolderDto[] = []
    const files: FileDto[] = []
    for (const page of query.data?.pages ?? []) {
      for (const result of page.results) {
        if (result.type === 'folder') folders.push(result)
        else if (result.type === 'file') files.push(result)
      }
    }
    return { folders, files }
  }, [query.data])

  const setCategory = (value: FileCategory | undefined) => {
    const next = new URLSearchParams({ q })
    if (value) next.set('category', value)
    setParams(next, { replace: true })
  }

  if (!q) {
    return (
      <>
        <PageHeader title="Search" />
        <EmptyState
          icon={Search}
          title="Search your drive"
          description="Type a name in the search box above and press Enter."
        />
      </>
    )
  }

  return (
    <>
      <PageHeader title="Search results" description={`Results for “${q}”`} />
      <div
        role="group"
        aria-label="Filter by type"
        className="-mx-1 mb-4 flex gap-1.5 overflow-x-auto px-1 pb-1"
      >
        {CATEGORY_FILTERS.map((filter) => {
          const selected = filter.value === category
          return (
            <Button
              key={filter.label}
              size="sm"
              variant={selected ? 'secondary' : 'ghost'}
              aria-pressed={selected}
              className={cn('rounded-full px-3', selected && 'ring-1 ring-border')}
              onClick={() => setCategory(filter.value)}
            >
              {filter.label}
            </Button>
          )
        })}
      </div>
      <ItemBrowser
        key={`${q}|${category ?? ''}`}
        // Folders have no category, so a type filter shows files only.
        folders={category ? [] : folders}
        files={files}
        query={query}
        errorTitle="Search failed"
        emptyIcon={SearchX}
        emptyTitle="No results"
        emptyDescription={
          query.hasNextPage
            ? 'Nothing matched yet. Load more to keep searching.'
            : 'Try a different name or filter.'
        }
      />
      {files.length + folders.length === 0 && query.hasNextPage ? (
        <div className="mt-4 flex justify-center">
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      ) : null}
    </>
  )
}
