import { Download, FolderInput, Star, StarOff, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { DriveItem } from '@/features/drive/drive-item'
import { useItemActions } from '@/features/drive/item-actions-context'
import type { FileDto } from '@/types/api'

interface BulkActionBarProps {
  items: readonly DriveItem[]
  onClear: () => void
}

/** Actions for the current multi-selection. Requests run with bounded concurrency. */
export function BulkActionBar({ items, onClear }: BulkActionBarProps) {
  const actions = useItemActions()
  const [busy, setBusy] = useState(false)
  const files: FileDto[] = items.flatMap((item) => (item.kind === 'file' ? [item.file] : []))
  const toStar = files.filter((file) => !file.isStarred)
  const toUnstar = files.filter((file) => file.isStarred)

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await task()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="toolbar"
      aria-label="Selection actions"
      className="sticky top-16 z-20 mb-3 flex flex-wrap items-center gap-1 rounded-xl border bg-background/95 p-1.5 shadow-sm backdrop-blur md:top-18"
    >
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Clear selection"
        title="Clear selection"
        onClick={onClear}
      >
        <X aria-hidden="true" />
      </Button>
      <span role="status" className="mr-2 text-sm font-medium tabular-nums">
        {items.length} selected
      </span>
      <Button
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={() => actions.move(items, onClear)}
      >
        <FolderInput aria-hidden="true" />
        Move to…
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={busy || toStar.length === 0}
        onClick={() => void run(() => actions.setStarred(toStar, true))}
      >
        <Star aria-hidden="true" />
        Star
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={busy || toUnstar.length === 0}
        onClick={() => void run(() => actions.setStarred(toUnstar, false))}
      >
        <StarOff aria-hidden="true" />
        Unstar
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={busy}
        className="text-destructive hover:text-destructive"
        onClick={() =>
          void run(async () => {
            await actions.trash(items)
            onClear()
          })
        }
      >
        <Trash2 aria-hidden="true" />
        Move to trash
      </Button>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* Focusable wrapper so the reason is reachable while the button is disabled. */}
          <span
            tabIndex={0}
            className="rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Button variant="ghost" size="sm" disabled aria-describedby="bulk-download-hint">
              <Download aria-hidden="true" />
              Download
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>Download files one at a time</TooltipContent>
      </Tooltip>
      <span id="bulk-download-hint" className="sr-only">
        Download files one at a time
      </span>
    </div>
  )
}
