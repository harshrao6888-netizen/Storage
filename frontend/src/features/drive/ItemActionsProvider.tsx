import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { bulkSummary, runBulk, type BulkResult } from '@/features/drive/bulk'
import { itemId, itemName, nameStemLength, type DriveItem } from '@/features/drive/drive-item'
import { friendlyError, type DriveOperation } from '@/features/drive/errors'
import { ItemActionsContext, type ItemActions } from '@/features/drive/item-actions-context'
import { MoveDialog, type MoveDestination } from '@/features/drive/MoveDialog'
import { NameDialog } from '@/features/drive/NameDialog'
import { invalidateGroup } from '@/lib/query-keys'
import { fileDownloadUrl, trashFile, updateFile } from '@/services/files'
import { createFolder, trashFolder, updateFolder } from '@/services/folders'
import { restoreFromTrash } from '@/services/trash'
import type { FileDto } from '@/types/api'
import { assignLocation } from '@/utils/navigation'

/** Report a bulk result. A single item gets a specific success/error message. */
function report<T>(
  result: BulkResult<T>,
  {
    verb,
    operation,
    single,
    action,
  }: {
    verb: string
    operation: DriveOperation
    single: (item: T) => string
    action?: { label: string; onClick: () => void }
  },
): void {
  const { succeeded, failed } = result
  const total = succeeded.length + failed.length
  if (total === 1) {
    if (succeeded.length === 1) toast.success(single(succeeded[0]), { action })
    else toast.error(friendlyError(failed[0].error, operation))
    return
  }
  const summary = bulkSummary(succeeded.length, failed.length, verb)
  if (failed.length === 0) {
    toast.success(summary, { action })
  } else {
    toast.error(summary, {
      description: friendlyError(failed[0].error, operation),
      action: succeeded.length > 0 ? action : undefined,
    })
  }
}

function quoted(name: string): string {
  return `“${name}”`
}

/** Defer opening a dialog until a menu that triggered it has closed and restored focus. */
function defer(fn: () => void): void {
  setTimeout(fn, 0)
}

/**
 * Owns the shared rename / move / new-folder dialogs and implements every
 * file & folder mutation, so lists, menus, the preview dialog and the bulk
 * action bar all behave the same way.
 */
export function ItemActionsProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [renaming, setRenaming] = useState<DriveItem | null>(null)
  const [moving, setMoving] = useState<{ items: readonly DriveItem[]; onDone?: () => void } | null>(
    null,
  )
  const [newFolderParent, setNewFolderParent] = useState<string | null>(null)

  const restore = useCallback(
    async (items: readonly DriveItem[]) => {
      const result = await runBulk(items, (item) => restoreFromTrash(itemId(item)))
      await invalidateGroup(queryClient, 'trashChanged')
      report(result, {
        verb: 'restored',
        operation: 'restore',
        single: (item) => `Restored ${quoted(itemName(item))}`,
      })
    },
    [queryClient],
  )

  const actions = useMemo<ItemActions>(
    () => ({
      rename: (item) => defer(() => setRenaming(item)),
      move: (items, onDone) => defer(() => setMoving({ items: [...items], onDone })),
      createFolder: (parentId) => defer(() => setNewFolderParent(parentId)),
      download: (file) => assignLocation(fileDownloadUrl(file.id)),
      setStarred: async (files, starred) => {
        const result = await runBulk(files, (file) => updateFile(file.id, { isStarred: starred }))
        await invalidateGroup(queryClient, 'itemChanged')
        report(result, {
          verb: starred ? 'starred' : 'unstarred',
          operation: 'star',
          single: (file: FileDto) =>
            starred ? `Starred ${quoted(file.name)}` : `Removed star from ${quoted(file.name)}`,
        })
        return result
      },
      trash: async (items) => {
        const result = await runBulk(items, (item) =>
          item.kind === 'file' ? trashFile(item.file.id) : trashFolder(item.folder.id),
        )
        await invalidateGroup(queryClient, 'trashChanged')
        const trashed = result.succeeded
        report(result, {
          verb: 'moved to trash',
          operation: 'trash',
          single: (item) => `${quoted(itemName(item))} moved to trash`,
          action:
            trashed.length > 0
              ? { label: 'Undo', onClick: () => void restore(trashed) }
              : undefined,
        })
        return result
      },
    }),
    [queryClient, restore],
  )

  const submitRename = async (name: string): Promise<string | null> => {
    const item = renaming
    if (!item) return null
    if (name === itemName(item)) {
      setRenaming(null)
      return null
    }
    try {
      if (item.kind === 'file') await updateFile(item.file.id, { name })
      else await updateFolder(item.folder.id, { name })
    } catch (error) {
      return friendlyError(error, 'rename')
    }
    setRenaming(null)
    await invalidateGroup(queryClient, 'itemChanged')
    toast.success('Renamed')
    return null
  }

  const submitNewFolder = async (name: string): Promise<string | null> => {
    const parentId = newFolderParent
    if (!parentId) return null
    try {
      await createFolder({ name, parentId })
    } catch (error) {
      return friendlyError(error, 'create-folder')
    }
    setNewFolderParent(null)
    await invalidateGroup(queryClient, 'folderCreated')
    toast.success(`Created folder ${quoted(name)}`)
    return null
  }

  const submitMove = async (destination: MoveDestination) => {
    const current = moving
    if (!current) return
    const result = await runBulk(current.items, (item) =>
      item.kind === 'file'
        ? updateFile(item.file.id, { folderId: destination.id })
        : updateFolder(item.folder.id, { parentId: destination.id }),
    )
    setMoving(null)
    await invalidateGroup(queryClient, 'itemChanged')
    report(result, {
      verb: 'moved',
      operation: 'move',
      single: (item) => `Moved ${quoted(itemName(item))} to ${quoted(destination.name)}`,
    })
    current.onDone?.()
  }

  return (
    <ItemActionsContext.Provider value={actions}>
      {children}
      <NameDialog
        open={renaming !== null}
        title="Rename"
        description={
          renaming?.kind === 'file'
            ? 'Enter a new name. The file extension is kept.'
            : 'Enter a new name for the folder.'
        }
        label="Name"
        submitLabel="Rename"
        initialName={renaming ? itemName(renaming) : ''}
        selectEnd={renaming?.kind === 'file' ? nameStemLength(renaming.file.name) : undefined}
        onSubmit={submitRename}
        onClose={() => setRenaming(null)}
      />
      <NameDialog
        open={newFolderParent !== null}
        title="New folder"
        description="Create a folder in the current location."
        label="Folder name"
        submitLabel="Create"
        initialName="Untitled folder"
        onSubmit={submitNewFolder}
        onClose={() => setNewFolderParent(null)}
      />
      <MoveDialog
        items={moving?.items ?? null}
        onMove={submitMove}
        onClose={() => setMoving(null)}
      />
    </ItemActionsContext.Provider>
  )
}
