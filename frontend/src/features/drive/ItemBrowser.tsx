import { AlertCircle, Folder, Star, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { BulkActionBar } from '@/features/drive/BulkActionBar'
import {
  fileItem,
  folderItem,
  folderPath,
  itemKey,
  itemName,
  type DriveItem,
} from '@/features/drive/drive-item'
import { useItemActions } from '@/features/drive/item-actions-context'
import { ItemContextMenuContent, ItemMenuButton } from '@/features/drive/ItemMenu'
import { useSelection, type Selection } from '@/features/drive/useSelection'
import { fileTypeLabel, formatDate } from '@/features/files/file-display'
import { FilePreviewDialog } from '@/features/files/FilePreviewDialog'
import { FileTypeIcon } from '@/features/files/FileTypeIcon'
import { FileThumbnail } from '@/features/media/FileThumbnail'
import { useViewMode } from '@/hooks/useViewMode'
import { cn } from '@/lib/utils'
import type { FileDto, FolderDto } from '@/types/api'
import type { ViewMode } from '@/types/preferences'
import { formatBytes } from '@/utils/formatBytes'

/** The subset of an infinite query result the browser needs. */
export interface ListQueryState {
  isPending: boolean
  isError: boolean
  hasNextPage: boolean
  isFetchingNextPage: boolean
  isFetchNextPageError: boolean
  refetch: () => unknown
  fetchNextPage: () => unknown
}

export interface ItemBrowserProps {
  folders?: readonly FolderDto[]
  files: readonly FileDto[]
  query: ListQueryState
  emptyIcon: LucideIcon
  emptyTitle: string
  emptyDescription?: string
  errorTitle?: string
  /** Show the "Load more" button when another page exists. Defaults to true. */
  paginate?: boolean
  /** Compact empty state and headings for embedding (e.g. on the home page). */
  compact?: boolean
  /** Overrides the global grid/list preference. */
  viewMode?: ViewMode
  /** Multi-select checkboxes and the bulk action bar. Defaults to `!compact`. */
  selectable?: boolean
  /** Rendered between the selection bar and the lists (e.g. sort controls). */
  toolbar?: ReactNode
}

interface Row {
  item: DriveItem
  key: string
  name: string
}

interface RowProps {
  row: Row
  selection: Selection | null
  selectionActive: boolean
  onOpen: () => void
}

function useItemKeyDown(item: DriveItem) {
  const actions = useItemActions()
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Delete') {
      event.preventDefault()
      void actions.trash([item])
    } else if (event.key === 'F2') {
      event.preventDefault()
      actions.rename(item)
    }
  }
}

function SelectCheckbox({
  row,
  selection,
  visible,
  className,
}: {
  row: Row
  selection: Selection
  visible: boolean
  className?: string
}) {
  const checked = selection.isSelected(row.key)
  return (
    <input
      type="checkbox"
      aria-label={`Select ${row.name}`}
      checked={checked}
      onChange={(event) => {
        const native = event.nativeEvent
        selection.toggle(row.key, 'shiftKey' in native && native.shiftKey === true)
      }}
      onClick={(event) => event.stopPropagation()}
      className={cn(
        'size-4 cursor-pointer accent-primary transition-opacity',
        visible || checked
          ? 'opacity-100'
          : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100',
        className,
      )}
    />
  )
}

function StarBadge({ file }: { file: FileDto }) {
  if (!file.isStarred) return null
  return (
    <span className="inline-flex shrink-0 items-center" title="Starred">
      <Star aria-hidden="true" className="size-3.5 fill-current text-amber-500" />
      <span className="sr-only">(starred)</span>
    </span>
  )
}

function ItemIcon({ item, className }: { item: DriveItem; className?: string }) {
  return item.kind === 'file' ? (
    <FileTypeIcon file={item.file} className={className} strokeWidth={1.5} />
  ) : (
    <Folder aria-hidden="true" className={className} strokeWidth={1.5} />
  )
}

function GridCard({ row, selection, selectionActive, onOpen }: RowProps) {
  const { item } = row
  const onKeyDown = useItemKeyDown(item)
  const selected = selection?.isSelected(row.key) ?? false
  const meta =
    item.kind === 'file'
      ? `${formatBytes(item.file.sizeBytes)} · ${formatDate(item.file.createdAt)}`
      : 'Folder'
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <li
          className={cn(
            'group relative min-w-0 rounded-xl border bg-card transition-colors hover:bg-muted/60',
            selected && 'border-primary bg-primary/5 ring-1 ring-primary',
          )}
        >
          <button
            type="button"
            onClick={onOpen}
            onKeyDown={onKeyDown}
            aria-keyshortcuts="Delete F2"
            className="flex w-full flex-col overflow-hidden rounded-xl text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {item.kind === 'file' && item.file.hasThumbnail ? (
              <FileThumbnail
                file={item.file}
                className="aspect-[4/3] w-full bg-muted/60"
                iconClassName="size-10"
              />
            ) : (
              <span
                aria-hidden="true"
                className={cn(
                  'flex items-center justify-center bg-muted/60 text-muted-foreground',
                  item.kind === 'file' ? 'aspect-[4/3]' : 'h-20',
                )}
              >
                <ItemIcon item={item} className="size-10" />
              </span>
            )}
            <span className="flex min-w-0 flex-col gap-0.5 p-3 pr-9">
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate text-sm font-medium" title={row.name}>
                  {row.name}
                </span>
                {item.kind === 'file' ? <StarBadge file={item.file} /> : null}
              </span>
              <span className="truncate text-xs text-muted-foreground">{meta}</span>
            </span>
          </button>
          {selection ? (
            <span className="absolute top-2 left-2 flex rounded bg-background/80 p-0.5">
              <SelectCheckbox row={row} selection={selection} visible={selectionActive} />
            </span>
          ) : null}
          <ItemMenuButton item={item} onOpen={onOpen} className="absolute right-1.5 bottom-2" />
        </li>
      </ContextMenuTrigger>
      <ItemContextMenuContent item={item} onOpen={onOpen} />
    </ContextMenu>
  )
}

function TableRow({ row, selection, selectionActive, onOpen }: RowProps) {
  const { item } = row
  const onKeyDown = useItemKeyDown(item)
  const selected = selection?.isSelected(row.key) ?? false
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <tr
          aria-selected={selection ? selected : undefined}
          className={cn(
            'group border-t transition-colors hover:bg-muted/50',
            selected && 'bg-primary/5',
          )}
        >
          {selection ? (
            <td className="w-8 py-2 pl-3">
              <SelectCheckbox row={row} selection={selection} visible={selectionActive} />
            </td>
          ) : null}
          <td className="max-w-0 px-3 py-2">
            <button
              type="button"
              onClick={onOpen}
              onKeyDown={onKeyDown}
              aria-keyshortcuts="Delete F2"
              className="flex w-full min-w-0 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {item.kind === 'file' && item.file.hasThumbnail ? (
                <FileThumbnail
                  file={item.file}
                  className="size-6 shrink-0 rounded"
                  iconClassName="size-4"
                />
              ) : (
                <ItemIcon item={item} className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate" title={row.name}>
                {row.name}
              </span>
              {item.kind === 'file' ? <StarBadge file={item.file} /> : null}
            </button>
          </td>
          <td className="hidden px-3 py-2 whitespace-nowrap text-muted-foreground sm:table-cell">
            {item.kind === 'file' ? fileTypeLabel(item.file) : 'Folder'}
          </td>
          <td className="px-3 py-2 text-right whitespace-nowrap text-muted-foreground">
            {item.kind === 'file' ? formatBytes(item.file.sizeBytes) : '—'}
          </td>
          <td className="hidden px-3 py-2 whitespace-nowrap text-muted-foreground md:table-cell">
            {formatDate(item.kind === 'file' ? item.file.createdAt : item.folder.createdAt)}
          </td>
          <td className="w-10 py-1 pr-2 text-right">
            <ItemMenuButton item={item} onOpen={onOpen} />
          </td>
        </tr>
      </ContextMenuTrigger>
      <ItemContextMenuContent item={item} onOpen={onOpen} />
    </ContextMenu>
  )
}

function ItemSection({
  label,
  rows,
  viewMode,
  heading,
  selection,
  onOpen,
}: {
  label: string
  rows: readonly Row[]
  viewMode: ViewMode
  heading: boolean
  selection: Selection | null
  onOpen: (row: Row) => void
}) {
  if (rows.length === 0) return null
  const selectionActive = (selection?.count ?? 0) > 0
  const headingId = `section-${label.toLowerCase()}`
  const list =
    viewMode === 'grid' ? (
      <ul
        aria-label={label}
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
      >
        {rows.map((row) => (
          <GridCard
            key={row.key}
            row={row}
            selection={selection}
            selectionActive={selectionActive}
            onOpen={() => onOpen(row)}
          />
        ))}
      </ul>
    ) : (
      <div className="overflow-x-auto rounded-xl border">
        <table aria-label={label} className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              {selection ? (
                <th scope="col" className="w-8 py-2 pl-3">
                  <span className="sr-only">Selected</span>
                </th>
              ) : null}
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
                {label === 'Folders' ? 'Created' : 'Uploaded'}
              </th>
              <th scope="col" className="w-10 py-2 pr-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <TableRow
                key={row.key}
                row={row}
                selection={selection}
                selectionActive={selectionActive}
                onOpen={() => onOpen(row)}
              />
            ))}
          </tbody>
        </table>
      </div>
    )

  if (!heading) return list
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h2 id={headingId} className="text-sm font-semibold tracking-wide text-muted-foreground">
        {label}
      </h2>
      {list}
    </section>
  )
}

function SelectAll({ selection, total }: { selection: Selection; total: number }) {
  const ref = useRef<HTMLInputElement>(null)
  const all = total > 0 && selection.count === total
  const some = selection.count > 0 && !all
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some
  }, [some])
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
      <input
        ref={ref}
        type="checkbox"
        className="size-4 accent-primary"
        checked={all}
        onChange={() => (all ? selection.clear() : selection.selectAll())}
      />
      Select all
    </label>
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

/**
 * Folder + file listing with grid/list views, per-item menus (⋮ and
 * right-click), keyboard shortcuts, multi-select with bulk actions, and the
 * preview dialog.
 */
export function ItemBrowser({
  folders = [],
  files,
  query,
  emptyIcon,
  emptyTitle,
  emptyDescription,
  errorTitle = "Couldn't load files",
  paginate = true,
  compact = false,
  viewMode: viewModeOverride,
  selectable = !compact,
  toolbar,
}: ItemBrowserProps) {
  const navigate = useNavigate()
  const { viewMode: preferredViewMode } = useViewMode()
  const viewMode = viewModeOverride ?? preferredViewMode

  const folderRows = useMemo<Row[]>(
    () =>
      folders.map((folder) => {
        const item = folderItem(folder)
        return { item, key: itemKey(item), name: itemName(item) }
      }),
    [folders],
  )
  const fileRows = useMemo<Row[]>(
    () =>
      files.map((file) => {
        const item = fileItem(file)
        return { item, key: itemKey(item), name: itemName(item) }
      }),
    [files],
  )
  const keys = useMemo(
    () => [...folderRows, ...fileRows].map((row) => row.key),
    [folderRows, fileRows],
  )
  const selection = useSelection(keys)
  const activeSelection = selectable ? selection : null
  const selectedItems = useMemo(
    () =>
      [...folderRows, ...fileRows]
        .filter((row) => selection.selected.has(row.key))
        .map((row) => row.item),
    [folderRows, fileRows, selection.selected],
  )

  // Track the open file by id so the dialog survives refetches/new pages.
  const [openId, setOpenId] = useState<string | null>(null)
  const openIndex = openId ? files.findIndex((file) => file.id === openId) : -1
  const openAt = (i: number) => setOpenId(files[i]?.id ?? null)
  const openRow = (row: Row) => {
    if (row.item.kind === 'folder') navigate(folderPath(row.item.folder.id))
    else setOpenId(row.item.file.id)
  }

  if (query.isPending) {
    return <LoadingSkeleton viewMode={viewMode} count={compact ? 4 : 10} />
  }

  const total = folderRows.length + fileRows.length

  if (query.isError && total === 0) {
    return (
      <EmptyState
        icon={AlertCircle}
        size={compact ? 'compact' : 'default'}
        headingLevel={compact ? 'h3' : 'h2'}
        title={errorTitle}
        description="Something went wrong while loading. Please try again."
      >
        <Button variant="outline" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </EmptyState>
    )
  }

  if (total === 0) {
    return (
      <>
        {toolbar}
        <EmptyState
          icon={emptyIcon}
          size={compact ? 'compact' : 'default'}
          headingLevel={compact ? 'h3' : 'h2'}
          title={emptyTitle}
          description={emptyDescription}
        />
      </>
    )
  }

  const headings = folderRows.length > 0

  return (
    <div className="space-y-4">
      {activeSelection && activeSelection.count > 0 ? (
        <BulkActionBar items={selectedItems} onClear={activeSelection.clear} />
      ) : null}

      {toolbar || activeSelection ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {activeSelection ? <SelectAll selection={activeSelection} total={total} /> : <span />}
          {toolbar}
        </div>
      ) : null}

      <ItemSection
        label="Folders"
        rows={folderRows}
        viewMode={viewMode}
        heading={headings}
        selection={activeSelection}
        onOpen={openRow}
      />
      <ItemSection
        label="Files"
        rows={fileRows}
        viewMode={viewMode}
        heading={headings}
        selection={activeSelection}
        onOpen={openRow}
      />

      {query.isFetchNextPageError ? (
        <p role="alert" className="text-center text-sm text-destructive">
          Couldn&apos;t load more.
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
