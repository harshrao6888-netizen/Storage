import { ArrowDownWideNarrow, ArrowUpNarrowWide, FolderOpen } from 'lucide-react'
import { useId, useState } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { FileBrowser } from '@/features/files/FileBrowser'
import { cn } from '@/lib/utils'
import type { FileSort, SortOrder } from '@/services/files'
import type { FileCategory } from '@/types/api'

const SORT_OPTIONS: { value: FileSort; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'date', label: 'Date uploaded' },
  { value: 'size', label: 'Size' },
]

const CATEGORY_FILTERS: { value: FileCategory | undefined; label: string }[] = [
  { value: undefined, label: 'All' },
  { value: 'photo', label: 'Photos' },
  { value: 'video', label: 'Videos' },
  { value: 'document', label: 'Documents' },
  { value: 'other', label: 'Other' },
]

function isFileSort(value: string): value is FileSort {
  return value === 'name' || value === 'date' || value === 'size'
}

export function DrivePage() {
  const sortId = useId()
  const [sort, setSort] = useState<FileSort>('date')
  const [order, setOrder] = useState<SortOrder>('desc')
  const [category, setCategory] = useState<FileCategory | undefined>(undefined)
  // A category filter only supports date ordering.
  const effectiveSort: FileSort = category ? 'date' : sort
  const nextOrder: SortOrder = order === 'asc' ? 'desc' : 'asc'
  const OrderIcon = order === 'asc' ? ArrowUpNarrowWide : ArrowDownWideNarrow

  return (
    <>
      <PageHeader title="My Drive" description="All your files and folders." />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="group"
          aria-label="Filter by type"
          className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:pb-0"
        >
          {CATEGORY_FILTERS.map((filter) => {
            const selected = filter.value === category
            return (
              <Button
                key={filter.label}
                size="sm"
                variant={selected ? 'secondary' : 'ghost'}
                aria-pressed={selected}
                className={cn('rounded-full px-3', selected && 'ring-1 ring-border')}
                onClick={() => setCategory(filter.value)}
              >
                {filter.label}
              </Button>
            )
          })}
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor={sortId} className="text-sm text-muted-foreground">
            Sort by
          </label>
          <select
            id={sortId}
            value={effectiveSort}
            disabled={category !== undefined}
            title={category ? 'Filtered views are sorted by date' : undefined}
            onChange={(event) => {
              if (isFileSort(event.target.value)) setSort(event.target.value)
            }}
            className="h-8 rounded-lg border bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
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
            onClick={() => setOrder(nextOrder)}
          >
            <OrderIcon aria-hidden="true" />
          </Button>
        </div>
      </div>

      <FileBrowser
        sort={effectiveSort}
        order={order}
        category={category}
        emptyIcon={FolderOpen}
        emptyTitle={category ? 'No files of this type' : 'No files yet'}
        emptyDescription={
          category
            ? 'Try another filter, or upload some files.'
            : 'Upload files with the New button, or drag and drop them here.'
        }
      />
    </>
  )
}
