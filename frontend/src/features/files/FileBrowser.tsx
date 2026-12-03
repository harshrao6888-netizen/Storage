import { AlertCircle, type LucideIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { FilePreviewDialog } from '@/features/files/FilePreviewDialog'
import { fileTypeLabel, formatDate } from '@/features/files/file-display'
import { FileTypeIcon } from '@/features/files/FileTypeIcon'
import { useFiles, type UseFilesOptions } from '@/features/files/useFiles'
import { useViewMode } from '@/hooks/useViewMode'
import type { FileDto } from '@/types/api'
import type { ViewMode } from '@/types/preferences'
import { formatBytes } from '@/utils/formatBytes'

interface FileBrowserProps extends UseFilesOptions {
  emptyIcon: LucideIcon
  emptyTitle: string
  emptyDescription?: string
  /** Show the "Load more" button when another page exists. Defaults to true. */
  paginate?: boolean
  /** Compact empty state and headings for embedding (e.g. on the home page). */
  compact?: boolean
  /** Overrides the global grid/list preference. */
  viewMode?: ViewMode
}

function FileGrid({ files, onOpen }: { files: readonly FileDto[]; onOpen: (i: number) => void }) {
  return (
    <ul
      aria-label="Files"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
    >
      {files.map((file, i) => {
        return (
          <li key={file.id} className="min-w-0">
            <button
              type="button"
              onClick={() => onOpen(i)}
              className="flex w-full flex-col overflow-hidden rounded-xl border bg-card text-left transition-colors outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span
                aria-hidden="true"
                className="flex aspect-[4/3] items-center justify-center bg-muted/60 text-muted-foreground"
              >
                <FileTypeIcon file={file} className="size-10" strokeWidth={1.5} />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5 p-3">
                <span className="truncate text-sm font-medium" title={file.name}>
                  {file.name}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {formatBytes(file.sizeBytes)} · {formatDate(file.createdAt)}
                </span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function FileTable({ files, onOpen }: { files: readonly FileDto[]; onOpen: (i: number) => void }) {
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table aria-label="Files" className="w-full text-sm">
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Name
            </th>
            <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">
              Type
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Size
            </th>
            <th scope="col" className="hidden px-3 py-2 font-medium md:table-cell">
              Uploaded
            </th>
          </tr>
        </thead>
        <tbody>
          {files.map((file, i) => {
            return (
              <tr
                key={file.id}
                onClick={() => onOpen(i)}
                className="cursor-pointer border-t transition-colors hover:bg-muted/50"
              >
                <td className="max-w-0 px-3 py-2">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      onOpen(i)
                    }}
                    className="flex w-full min-w-0 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <FileTypeIcon file={file} className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate" title={file.name}>
                      {file.name}
                    </span>
                  </button>
                </td>
                <td className="hidden px-3 py-2 whitespace-nowrap text-muted-foreground sm:table-cell">
                  {fileTypeLabel(file)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap text-muted-foreground">
                  {formatBytes(file.sizeBytes)}
                </td>
                <td className="hidden px-3 py-2 whitespace-nowrap text-muted-foreground md:table-cell">
                  {formatDate(file.createdAt)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function LoadingSkeleton({ viewMode, count }: { viewMode: ViewMode; count: number }) {
  return (
    <div aria-busy="true">
      <span className="sr-only" role="status">
        Loading files…
      </span>
      {viewMode === 'grid' ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: count }, (_, i) => (
            <Skeleton key={i} className="aspect-[4/5] rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {Array.from({ length: count }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      )}
    </div>
  )
}

/** Paginated file listing with grid/list views and a preview dialog. */
export function FileBrowser({
  sort,
  order,
  category,
  limit,
  emptyIcon,
  emptyTitle,
  emptyDescription,
  paginate = true,
  compact = false,
  viewMode: viewModeOverride,
}: FileBrowserProps) {
  const { viewMode: preferredViewMode } = useViewMode()
  const viewMode = viewModeOverride ?? preferredViewMode
  const query = useFiles({ sort, order, category, limit })
  const files = useMemo(() => query.data?.pages.flatMap((page) => page.files) ?? [], [query.data])

  // Track the open file by id so the dialog survives refetches/new pages.
  const [openId, setOpenId] = useState<string | null>(null)
  const openIndex = openId ? files.findIndex((file) => file.id === openId) : -1
  const openAt = (i: number) => setOpenId(files[i]?.id ?? null)

  if (query.isPending) {
    return <LoadingSkeleton viewMode={viewMode} count={compact ? 4 : 10} />
  }

  if (query.isError && files.length === 0) {
    return (
      <EmptyState
        icon={AlertCircle}
        size={compact ? 'compact' : 'default'}
        headingLevel={compact ? 'h3' : 'h2'}
        title="Couldn't load files"
        description="Something went wrong while loading your files."
      >
        <Button variant="outline" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </EmptyState>
    )
  }

  if (files.length === 0) {
    return (
      <EmptyState
        icon={emptyIcon}
        size={compact ? 'compact' : 'default'}
        headingLevel={compact ? 'h3' : 'h2'}
        title={emptyTitle}
        description={emptyDescription}
      />
    )
  }

  return (
    <div className="space-y-4">
      {viewMode === 'grid' ? (
        <FileGrid files={files} onOpen={openAt} />
      ) : (
        <FileTable files={files} onOpen={openAt} />
      )}

      {query.isFetchNextPageError ? (
        <p role="alert" className="text-center text-sm text-destructive">
          Couldn&apos;t load more files.
        </p>
      ) : null}

      {paginate && query.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      ) : null}

      <FilePreviewDialog
        files={files}
        index={openIndex}
        onIndexChange={openAt}
        onClose={() => setOpenId(null)}
      />
    </div>
  )
}
