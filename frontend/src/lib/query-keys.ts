import type { QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * Every React Query key used for drive data lives here, so mutations can
 * invalidate the right caches without guessing string literals.
 */
export const queryKeys = {
  /** `GET /files` listings (all files, category pages). */
  files: ['files'] as const,
  /** `GET /folders/:id/contents` (drive browser and the move-dialog picker). */
  folders: ['folders'] as const,
  folderContents: (folderId: string, params: Record<string, unknown> = {}) =>
    ['folders', 'contents', folderId, params] as const,
  recent: ['recent'] as const,
  starred: ['starred'] as const,
  trash: ['trash'] as const,
  search: ['search'] as const,
  searchResults: (q: string, category: string | undefined) => ['search', q, category ?? 'all'],
  storage: ['storage'] as const,
} as const

/** Which caches a kind of change can affect. */
export const invalidationGroups = {
  /** A file/folder's name, location or star changed. */
  itemChanged: [
    queryKeys.files,
    queryKeys.folders,
    queryKeys.recent,
    queryKeys.starred,
    queryKeys.search,
  ],
  /** A folder was created. */
  folderCreated: [queryKeys.folders, queryKeys.search],
  /** Items moved in or out of trash, or were deleted forever (quota changes too). */
  trashChanged: [
    queryKeys.files,
    queryKeys.folders,
    queryKeys.recent,
    queryKeys.starred,
    queryKeys.search,
    queryKeys.trash,
    queryKeys.storage,
  ],
  /** A new file finished uploading. */
  fileUploaded: [queryKeys.files, queryKeys.folders, queryKeys.recent, queryKeys.storage],
} satisfies Record<string, readonly QueryKey[]>

export function invalidateGroup(
  queryClient: QueryClient,
  group: keyof typeof invalidationGroups,
): Promise<void> {
  return Promise.all(
    invalidationGroups[group].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  ).then(() => undefined)
}
