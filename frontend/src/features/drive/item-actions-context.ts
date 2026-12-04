import { createContext, useContext } from 'react'
import type { BulkResult } from '@/features/drive/bulk'
import type { DriveItem } from '@/features/drive/drive-item'
import type { FileDto } from '@/types/api'

export interface ItemActions {
  /** Open the rename dialog. */
  rename: (item: DriveItem) => void
  /** Open the "Move to…" dialog. `onDone` runs after the move was attempted. */
  move: (items: readonly DriveItem[], onDone?: () => void) => void
  /** Open the "New folder" dialog for the given parent ('ROOT' or a folder id). */
  createFolder: (parentId: string) => void
  setStarred: (files: readonly FileDto[], starred: boolean) => Promise<BulkResult<FileDto>>
  /** Soft delete with an "Undo" toast. */
  trash: (items: readonly DriveItem[]) => Promise<BulkResult<DriveItem>>
  /** Download through the same-origin redirect endpoint. */
  download: (file: FileDto) => void
}

export const ItemActionsContext = createContext<ItemActions | null>(null)

export function useItemActions(): ItemActions {
  const actions = useContext(ItemActionsContext)
  if (!actions) throw new Error('useItemActions must be used inside <ItemActionsProvider>')
  return actions
}
