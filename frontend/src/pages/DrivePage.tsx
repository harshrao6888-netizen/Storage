import { useInfiniteQuery } from '@tanstack/react-query'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  FolderOpen,
  FolderPlus,
  FolderX,
} from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Breadcrumbs } from '@/features/drive/Breadcrumbs'
import { useItemActions } from '@/features/drive/item-actions-context'
import { ItemBrowser } from '@/features/drive/ItemBrowser'
import { DEFAULT_PAGE_SIZE } from '@/features/files/useFiles'
import { UploadButton } from '@/features/uploads/UploadButton'
import { queryKeys } from '@/lib/query-keys'
import { ApiError } from '@/services/api'
import type { FileSort, SortOrder } from '@/services/files'
import { getFolderContents } from '@/services/folders'
import { ROOT_FOLDER_ID, type Breadcrumb } from '@/types/api'

const SORT_OPTIONS: { value: FileSort; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'date', label: 'Date' },
  { value: 'size', label: 'Size' },
]

function isFileSort(value: string): value is FileSort {
  return value === 'name' || value === 'date' || value === 'size'
}

function SortControls({
  sort,
  order,
  onSortChange,
  onOrderChange,
}: {
  sort: FileSort
  order: SortOrder
  onSortChange: (sort: FileSort) => void
  onOrderChange: (order: SortOrder) => void
}) {
  const sortId = useId()
  const nextOrder: SortOrder = order === 'asc' ? 'desc' : 'asc'
  const OrderIcon = order === 'asc' ? ArrowUpNarrowWide : ArrowDownWideNarrow
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={sortId} className="text-sm text-muted-foreground">
        Sort by
      </label>
      <select
        id={sortId}
        value={sort}
        onChange={(event) => {
          if (isFileSort(event.target.value)) onSortChange(event.target.value)
        }}
        className="h-8 rounded-lg border bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {SORT_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <Button
        variant="outline"
        size="icon"
        aria-label={`Sort ${nextOrder === 'asc' ? 'ascending' : 'descending'}`}
        title={order === 'asc' ? 'Ascending' : 'Descending'}
        onClick={() => onOrderChange(nextOrder)}
      >
        <OrderIcon aria-hidden="true" />
      </Button>
    </div>
  )
}

export function DrivePage() {
  const { folderId = ROOT_FOLDER_ID } = useParams()
  const actions = useItemActions()
  const [sort, setSort] = useState<FileSort>('date')
  const [order, setOrder] = useState<SortOrder>('desc')
  const isRoot = folderId === ROOT_FOLDER_ID

  const query = useInfiniteQuery({
    queryKey: queryKeys.folderContents(folderId, { sort, order }),
    queryFn: ({ pageParam, signal }) =>
      getFolderContents(
        folderId,
        { sort, order, limit: DEFAULT_PAGE_SIZE, cursor: pageParam },
        signal,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  })

  const firstPage = query.data?.pages[0]
  // Subfolders only arrive with the first page.
  const folders = useMemo(() => firstPage?.folders ?? [], [firstPage])
  const files = useMemo(() => query.data?.pages.flatMap((page) => page.files) ?? [], [query.data])

  const folderName = isRoot ? 'My Drive' : (firstPage?.folder?.name ?? 'Folder')
  const ancestors: Breadcrumb[] = (firstPage?.breadcrumbs ?? []).filter(
    (crumb) => crumb.id !== folderId,
  )

  if (query.isError && query.error instanceof ApiError && query.error.status === 404) {
    return (
      <>
        <PageHeader title="Folder not found" />
        <EmptyState
          icon={FolderX}
          title="This folder doesn't exist"
          description="It may have been moved to trash or deleted."
        >
          <Button asChild variant="outline" className="mt-2">
            <Link to="/drive">Go to My Drive</Link>
          </Button>
        </EmptyState>
      </>
    )
  }

  return (
    <>
      {!isRoot ? <Breadcrumbs ancestors={ancestors} current={folderName} /> : null}
      <PageHeader
        title={folderName}
        description={
          isRoot ? 'All your files and folders.' : 'Files you upload here are saved in this folder.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <UploadButton folderId={folderId} folderName={folderName} />
            <Button variant="outline" onClick={() => actions.createFolder(folderId)}>
              <FolderPlus aria-hidden="true" />
              New folder
            </Button>
          </div>
        }
      />

      <ItemBrowser
        // Reset selection and preview when switching folders.
        key={folderId}
        folders={folders}
        files={files}
        query={query}
        errorTitle="Couldn't load this folder"
        emptyIcon={FolderOpen}
        emptyTitle={isRoot ? 'No files yet' : 'This folder is empty'}
        emptyDescription="Use the Upload files button above, or drag and drop files here."
        toolbar={
          <SortControls sort={sort} order={order} onSortChange={setSort} onOrderChange={setOrder} />
        }
      />
    </>
  )
}
