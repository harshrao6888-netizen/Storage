import type { LucideIcon } from 'lucide-react'
import { useMemo } from 'react'
import { ItemBrowser } from '@/features/drive/ItemBrowser'
import { useFiles, type UseFilesOptions } from '@/features/files/useFiles'
import type { ViewMode } from '@/types/preferences'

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

/** Paginated flat file listing (all files, a category, recent or starred). */
export function FileBrowser({ source, sort, order, category, limit, ...props }: FileBrowserProps) {
  const query = useFiles({ source, sort, order, category, limit })
  const files = useMemo(() => query.data?.pages.flatMap((page) => page.files) ?? [], [query.data])
  return <ItemBrowser files={files} query={query} {...props} />
}
