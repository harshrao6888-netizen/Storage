import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Folder, FolderOpen } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { itemName, itemParentId, type DriveItem } from '@/features/drive/drive-item'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { getFolderContents } from '@/services/folders'
import { ROOT_FOLDER_ID, type Breadcrumb } from '@/types/api'

export interface MoveDestination {
  id: string
  name: string
}

interface MoveDialogProps {
  items: readonly DriveItem[] | null
  onMove: (destination: MoveDestination) => Promise<void>
  onClose: () => void
}

const ROOT_CRUMB: Breadcrumb = { id: ROOT_FOLDER_ID, name: 'My Drive' }

function FolderPicker({
  items,
  onMove,
  onClose,
}: {
  items: readonly DriveItem[]
  onMove: MoveDialogProps['onMove']
  onClose: () => void
}) {
  const [browseId, setBrowseId] = useState(() => itemParentId(items[0]))
  const [pending, setPending] = useState(false)
  const movingFolderIds = useMemo(
    () => new Set(items.flatMap((item) => (item.kind === 'folder' ? [item.folder.id] : []))),
    [items],
  )

  // Only the first page is needed: it always carries every subfolder.
  const query = useQuery({
    queryKey: queryKeys.folderContents(browseId, { picker: true }),
    queryFn: ({ signal }) =>
      getFolderContents(browseId, { sort: 'name', order: 'asc', limit: 1 }, signal),
  })

  const crumbs: Breadcrumb[] = [ROOT_CRUMB]
  if (browseId !== ROOT_FOLDER_ID && query.data) {
    crumbs.push(...query.data.breadcrumbs)
    const folder = query.data.folder
    if (folder && crumbs.at(-1)?.id !== folder.id) crumbs.push({ id: folder.id, name: folder.name })
  }
  const current = crumbs.at(-1) ?? ROOT_CRUMB
  const currentName =
    browseId === ROOT_FOLDER_ID ? ROOT_CRUMB.name : (query.data?.folder?.name ?? '')

  const alreadyHere = items.every((item) => itemParentId(item) === browseId)
  const insideMovedFolder = crumbs.some((crumb) => movingFolderIds.has(crumb.id))
  const blockedReason = alreadyHere
    ? items.length === 1
      ? 'The item is already in this folder.'
      : 'The items are already in this folder.'
    : insideMovedFolder
      ? "A folder can't be moved into itself."
      : null
  const canMove = !pending && query.isSuccess && blockedReason === null

  const move = async () => {
    if (!canMove) return
    setPending(true)
    try {
      await onMove({ id: browseId, name: currentName || current.name })
    } finally {
      setPending(false)
    }
  }

  const subject = items.length === 1 ? `“${itemName(items[0])}”` : `${items.length} items`

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Move {items.length === 1 ? 'item' : `${items.length} items`}</DialogTitle>
        <DialogDescription>
          Choose a destination folder for <span className="break-all">{subject}</span>.
        </DialogDescription>
      </DialogHeader>

      <nav aria-label="Destination folder path">
        <ol className="flex flex-wrap items-center gap-1 text-sm">
          {crumbs.map((crumb, i) => {
            const last = i === crumbs.length - 1
            return (
              <li key={crumb.id} className="flex min-w-0 items-center gap-1">
                {i > 0 ? (
                  <ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
                ) : null}
                {last ? (
                  <span aria-current="location" className="truncate font-medium">
                    {crumb.name}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setBrowseId(crumb.id)}
                    className="truncate rounded text-muted-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {crumb.name}
                  </button>
                )}
              </li>
            )
          })}
        </ol>
      </nav>

      <div className="min-h-40 rounded-lg border">
        {query.isPending ? (
          <div className="space-y-2 p-2" aria-busy="true">
            <span className="sr-only" role="status">
              Loading folders…
            </span>
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : query.isError ? (
          <div className="flex flex-col items-center gap-2 p-6 text-center">
            <p role="alert" className="text-sm text-muted-foreground">
              Couldn&apos;t load folders.
            </p>
            <Button size="sm" variant="outline" onClick={() => setBrowseId(ROOT_FOLDER_ID)}>
              Go to My Drive
            </Button>
          </div>
        ) : query.data.folders.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">No folders here.</p>
        ) : (
          <ul aria-label="Folders" className="max-h-64 overflow-y-auto p-1">
            {query.data.folders.map((folder) => {
              const moving = movingFolderIds.has(folder.id)
              return (
                <li key={folder.id}>
                  <button
                    type="button"
                    disabled={moving}
                    onClick={() => setBrowseId(folder.id)}
                    aria-label={moving ? `${folder.name} (being moved)` : `Open ${folder.name}`}
                    className={cn(
                      'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
                      'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent',
                    )}
                  >
                    <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{folder.name}</span>
                    {moving ? (
                      <span aria-hidden="true" className="ml-auto text-xs text-muted-foreground">
                        Being moved
                      </span>
                    ) : (
                      <ChevronRight
                        aria-hidden="true"
                        className="ml-auto size-4 text-muted-foreground"
                      />
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {blockedReason && query.isSuccess ? (
        <p className="text-xs text-muted-foreground">{blockedReason}</p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" disabled={!canMove} onClick={() => void move()}>
          <FolderOpen aria-hidden="true" />
          {pending ? 'Moving…' : 'Move here'}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

/** "Move to…" dialog with a folder picker that browses folders only. */
export function MoveDialog({ items, onMove, onClose }: MoveDialogProps) {
  const open = items !== null && items.length > 0
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open ? <FolderPicker items={items} onMove={onMove} onClose={onClose} /> : null}
    </Dialog>
  )
}
