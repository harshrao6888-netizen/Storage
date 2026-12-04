import { AlertCircle, Play, Star, type LucideIcon } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate } from '@/features/files/file-display'
import { useFiles } from '@/features/files/useFiles'
import { FileThumbnail } from '@/features/media/FileThumbnail'
import { durationLabel, formatDuration, groupByUploadMonth } from '@/features/media/media-format'
import { PhotoViewer } from '@/features/media/PhotoViewer'
import { useInfiniteScroll } from '@/features/media/useInfiniteScroll'
import { VideoPlayerDialog } from '@/features/media/VideoPlayerDialog'
import { cn } from '@/lib/utils'
import type { FileDto } from '@/types/api'

type Variant = 'photo' | 'video'

interface MediaLibraryProps {
  variant: Variant
  emptyIcon: LucideIcon
  emptyTitle: string
  emptyDescription: string
}

const GRID: Record<Variant, string> = {
  photo: 'grid grid-cols-3 gap-1 sm:grid-cols-4 sm:gap-1.5 md:grid-cols-5 lg:grid-cols-6',
  video: 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4',
}

function PhotoTile({ file, onOpen }: { file: FileDto; onOpen: () => void }) {
  return (
    <li className="relative min-w-0">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${file.name}, uploaded ${formatDate(file.createdAt)}${file.isStarred ? ', starred' : ''}`}
        title={file.name}
        className="block aspect-square w-full overflow-hidden rounded-md bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring"
      >
        <FileThumbnail
          file={file}
          className="size-full transition-transform duration-200 hover:scale-[1.03]"
          iconClassName="size-8"
        />
      </button>
      {file.isStarred ? (
        <Star
          aria-hidden="true"
          className="pointer-events-none absolute top-1.5 right-1.5 size-4 fill-amber-400 text-amber-400 drop-shadow"
        />
      ) : null}
    </li>
  )
}

function VideoTile({ file, onOpen }: { file: FileDto; onOpen: () => void }) {
  const duration = formatDuration(file.durationSec)
  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onOpen}
        className="group flex w-full flex-col gap-1.5 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring"
      >
        <span className="relative block aspect-video w-full overflow-hidden rounded-lg bg-muted">
          {/* Placeholder shows only the play badge (no type icon underneath). */}
          <FileThumbnail file={file} className="size-full" iconClassName="hidden" />
          <span
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/20"
          >
            <span className="flex size-11 items-center justify-center rounded-full bg-black/60 text-white">
              <Play className="size-5 translate-x-px fill-current" />
            </span>
          </span>
          {duration ? (
            <span className="absolute right-1.5 bottom-1.5 rounded bg-black/75 px-1.5 py-0.5 text-xs font-medium text-white tabular-nums">
              <span aria-hidden="true" data-testid="duration-badge">
                {duration}
              </span>
              <span className="sr-only">{`Duration ${durationLabel(file.durationSec)}`}</span>
            </span>
          ) : null}
          {file.isStarred ? (
            <Star
              aria-hidden="true"
              className="absolute top-1.5 right-1.5 size-4 fill-amber-400 text-amber-400 drop-shadow"
            />
          ) : null}
        </span>
        <span className="flex min-w-0 flex-col px-0.5">
          <span className="truncate text-sm font-medium" title={file.name}>
            {file.name}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {formatDate(file.createdAt)}
            {file.isStarred ? <span className="sr-only">, starred</span> : null}
          </span>
        </span>
      </button>
    </li>
  )
}

function LoadingGrid({ variant }: { variant: Variant }) {
  return (
    <div aria-busy="true">
      <span className="sr-only" role="status">
        Loading…
      </span>
      <Skeleton className="mb-3 h-5 w-32" />
      <div className={GRID[variant]}>
        {Array.from({ length: 12 }, (_, i) => (
          <Skeleton
            key={i}
            className={variant === 'photo' ? 'aspect-square rounded-md' : 'aspect-video rounded-lg'}
          />
        ))}
      </div>
    </div>
  )
}

/**
 * Photos / Videos library: thumbnails grouped by upload month, infinite
 * loading (with a "Load more" fallback) and the full-screen viewer/player.
 */
export function MediaLibrary({
  variant,
  emptyIcon,
  emptyTitle,
  emptyDescription,
}: MediaLibraryProps) {
  const query = useFiles({ category: variant, order: 'desc' })
  const files = useMemo(() => query.data?.pages.flatMap((page) => page.files) ?? [], [query.data])
  const groups = useMemo(() => groupByUploadMonth(files), [files])

  // Track the open file by id so the viewer survives refetches and new pages.
  const [openId, setOpenId] = useState<string | null>(null)
  const openIndex = openId ? files.findIndex((file) => file.id === openId) : -1

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = query
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])
  const sentinelRef = useInfiniteScroll<HTMLDivElement>(
    hasNextPage && !isFetchingNextPage && !isFetchNextPageError,
    loadMore,
  )

  if (query.isPending) return <LoadingGrid variant={variant} />

  if (query.isError && files.length === 0) {
    return (
      <EmptyState
        icon={AlertCircle}
        title={variant === 'photo' ? "Couldn't load photos" : "Couldn't load videos"}
        description="Something went wrong while loading. Please try again."
      >
        <Button variant="outline" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </EmptyState>
    )
  }

  if (files.length === 0) {
    return <EmptyState icon={emptyIcon} title={emptyTitle} description={emptyDescription} />
  }

  const Tile = variant === 'photo' ? PhotoTile : VideoTile

  return (
    <div className="space-y-6">
      <p className="text-xs text-muted-foreground">Grouped by upload date.</p>
      {groups.map((group) => {
        const headingId = `${variant}-month-${group.key}`
        return (
          <section key={group.key} aria-labelledby={headingId} className="space-y-2">
            <h2 id={headingId} className="text-sm font-semibold text-muted-foreground">
              {group.label}
            </h2>
            <ul className={cn(GRID[variant])}>
              {group.files.map((file) => (
                <Tile key={file.id} file={file} onOpen={() => setOpenId(file.id)} />
              ))}
            </ul>
          </section>
        )
      })}

      <div ref={sentinelRef} aria-hidden="true" className="h-px" />

      {isFetchNextPageError ? (
        <p role="alert" className="text-center text-sm text-destructive">
          Couldn&apos;t load more.
        </p>
      ) : null}
      {hasNextPage ? (
        <div className="flex justify-center">
          <Button variant="outline" disabled={isFetchingNextPage} onClick={loadMore}>
            {isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      ) : null}

      {variant === 'photo' ? (
        <PhotoViewer
          files={files}
          index={openIndex}
          onIndexChange={(i) => setOpenId(files[i]?.id ?? null)}
          onClose={() => setOpenId(null)}
          onReachEnd={loadMore}
        />
      ) : (
        <VideoPlayerDialog
          file={openIndex >= 0 ? files[openIndex] : undefined}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  )
}
