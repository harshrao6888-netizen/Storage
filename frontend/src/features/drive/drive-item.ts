import type { FileDto, FolderDto } from '@/types/api'

/** A file or folder shown in a drive listing. */
export type DriveItem = { kind: 'file'; file: FileDto } | { kind: 'folder'; folder: FolderDto }

export function fileItem(file: FileDto): DriveItem {
  return { kind: 'file', file }
}

export function folderItem(folder: FolderDto): DriveItem {
  return { kind: 'folder', folder }
}

/** Stable key unique across files and folders. */
export function itemKey(item: DriveItem): string {
  return item.kind === 'file' ? `file:${item.file.id}` : `folder:${item.folder.id}`
}

export function itemId(item: DriveItem): string {
  return item.kind === 'file' ? item.file.id : item.folder.id
}

export function itemName(item: DriveItem): string {
  return item.kind === 'file' ? item.file.name : item.folder.name
}

/** Id of the folder containing the item ('ROOT' at the top level). */
export function itemParentId(item: DriveItem): string {
  return item.kind === 'file' ? item.file.folderId : item.folder.parentId
}

export function folderPath(folderId: string): string {
  return folderId === 'ROOT' ? '/drive' : `/drive/folders/${encodeURIComponent(folderId)}`
}

/** Length of the part of a file name before its extension (0 when there is none). */
export function nameStemLength(name: string): number {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? dot : name.length
}

export const NAME_MAX_LENGTH = 255

/** Returns an error message, or null when the (trimmed) name is acceptable. */
export function validateItemName(raw: string): string | null {
  const name = raw.trim()
  if (name.length === 0) return 'Enter a name.'
  if (name.length > NAME_MAX_LENGTH) return `Names can be at most ${NAME_MAX_LENGTH} characters.`
  return null
}
