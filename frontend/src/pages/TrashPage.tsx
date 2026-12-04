import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Folder, Info, RotateCcw, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { friendlyError } from '@/features/drive/errors'
import { formatDate } from '@/features/files/file-display'
import { FileTypeIcon } from '@/features/files/FileTypeIcon'
import { DEFAULT_PAGE_SIZE } from '@/features/files/useFiles'
import { VERSIONS_RETAINED_MESSAGE } from '@/features/trash/messages'
import { invalidateGroup, queryKeys } from '@/lib/query-keys'
import { deleteForever, listTrash, restoreFromTrash } from '@/services/trash'
import { ROOT_FOLDER_ID, type TrashItemDto } from '@/types/api'
import { formatBytes } from '@/utils/formatBytes'

function TrashIcon({ item }: { item: TrashItemDto }) {
  if (item.type === 'folder') {
    return <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
  }
  return (
    <FileTypeIcon
      file={{ mimeType: item.mimeType ?? '', category: item.category ?? 'other' }}
      className="size-4 shrink-0 text-muted-foreground"
    />
  )
}

function ConfirmDeleteDialog({
  item,
  pending,
  onConfirm,
  onClose,
}: {
  item: TrashItemDto | null
  pending: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <AlertDialog open={item !== null} onOpenChange={(open) => !open && onClose()}>
      {item ? (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words">
              Delete “{item.name}” forever?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This can&apos;t be undone from the app.
              {item.type === 'folder'
                ? ' Everything inside this folder will be deleted too.'
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {/* Radix focuses Cancel when an alert dialog opens. */}
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={onConfirm}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              <Trash2 aria-hidden="true" />
              {pending ? 'Deleting…' : 'Delete forever'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  )
}

export function TrashPage() {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState<TrashItemDto | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const query = useInfiniteQuery({
    queryKey: [...queryKeys.trash, 'list'],
    queryFn: ({ pageParam, signal }) =>
      listTrash({ limit: DEFAULT_PAGE_SIZE, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  })
  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data])

  const restore = async (item: TrashItemDto) => {
    setBusyId(item.id)
    try {
      const result = await restoreFromTrash(item.id)
      const movedToRoot =
        result.restoredTo === ROOT_FOLDER_ID && item.originalParentId !== ROOT_FOLDER_ID
      toast.success(
        movedToRoot
          ? `Restored “${item.name}” to My Drive because its original folder no longer exists`
          : `Restored “${item.name}”`,
      )
    } catch (error) {
      toast.error(friendlyError(error, 'restore'))
    } finally {
      setBusyId(null)
      await invalidateGroup(queryClient, 'trashChanged')
    }
  }

  const confirmDelete = async () => {
    const item = confirming
    if (!item) return
    setDeleting(true)
    try {
      const result = await deleteForever(item.id)
      if (result.versionsRetained) {
        setNotice(VERSIONS_RETAINED_MESSAGE)
        toast.success(VERSIONS_RETAINED_MESSAGE)
      } else {
        setNotice(null)
        toast.success(`Deleted “${item.name}” forever`)
      }
      setConfirming(null)
    } catch (error) {
      toast.error(friendlyError(error, 'delete'))
      setConfirming(null)
    } finally {
      setDeleting(false)
      await invalidateGroup(queryClient, 'trashChanged')
    }
  }

  let body
  if (query.isPending) {
    body = (
      <div aria-busy="true" className="space-y-2">
        <span className="sr-only" role="status">
          Loading trash…
        </span>
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    )
  } else if (query.isError && items.length === 0) {
    body = (
      <EmptyState
        icon={AlertCircle}
        title="Couldn't load trash"
        description="Something went wrong while loading. Please try again."
      >
        <Button variant="outline" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </EmptyState>
    )
  } else if (items.length === 0) {
    body = (
      <EmptyState
        icon={Trash2}
        title="Trash is empty"
        description="Items you move to trash appear here until you restore or delete them."
      />
    )
  } else {
    body = (
      <div className="space-y-4">
        <ul aria-label="Trashed items" className="divide-y rounded-xl border">
          {items.map((item) => (
            <li
              key={`${item.type}:${item.id}`}
              className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <TrashIcon item={item} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" title={item.name}>
                    {item.name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {item.type === 'folder' ? 'Folder' : formatBytes(item.sizeBytes ?? 0)} · Deleted{' '}
                    {formatDate(item.deletedAt)}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyId === item.id}
                  aria-label={`Restore ${item.name}`}
                  onClick={() => void restore(item)}
                >
                  <RotateCcw aria-hidden="true" />
                  Restore
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={busyId === item.id}
                  aria-label={`Delete ${item.name} forever`}
                  onClick={() => setConfirming(item)}
                >
                  <Trash2 aria-hidden="true" />
                  Delete forever
                </Button>
              </div>
            </li>
          ))}
        </ul>
        {query.isFetchNextPageError ? (
          <p role="alert" className="text-center text-sm text-destructive">
            Couldn&apos;t load more.
          </p>
        ) : null}
        {query.hasNextPage ? (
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
      </div>
    )
  }

  return (
    <>
      <PageHeader
        title="Trash"
        description="Restore items, or delete them forever. Deleting a folder removes everything inside it."
      />
      {notice ? (
        <div
          role="status"
          className="mb-4 flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm"
        >
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="flex-1">{notice}</p>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Dismiss notice"
            onClick={() => setNotice(null)}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ) : null}
      {body}
      <ConfirmDeleteDialog
        item={confirming}
        pending={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => !deleting && setConfirming(null)}
      />
    </>
  )
}
