import { CheckCircle2, ChevronDown, CircleAlert, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { overallProgress, useUploadState } from '@/features/uploads/hooks'
import {
  isCancelable,
  isRetryable,
  uploadManager,
  type UploadItem,
  type UploadStatus,
} from '@/features/uploads/upload-manager'
import { cn } from '@/lib/utils'
import { formatBytes } from '@/utils/formatBytes'

export const UPLOAD_PANEL_ID = 'upload-panel'

const STATUS_TEXT: Record<UploadStatus, string> = {
  queued: 'Waiting…',
  hashing: 'Preparing…',
  uploading: 'Uploading',
  verifying: 'Verifying…',
  done: 'Uploaded',
  failed: 'Failed',
  canceled: 'Canceled',
}

function statusText(item: UploadItem): string {
  if (item.status === 'uploading') return `Uploading ${Math.round(item.progress * 100)}%`
  if (item.status === 'failed') return item.error ?? 'Upload failed.'
  return STATUS_TEXT[item.status]
}

function UploadRow({ item }: { item: UploadItem }) {
  const showProgress = item.status === 'uploading' || item.status === 'verifying'
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span aria-hidden="true" className="mt-0.5 shrink-0">
        {item.status === 'done' ? (
          <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
        ) : item.status === 'failed' ? (
          <CircleAlert className="size-4 text-destructive" />
        ) : (
          <span className="block size-4" />
        )}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm font-medium" title={item.name}>
            {item.name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(item.size)}</span>
        </div>
        {showProgress ? (
          <Progress
            value={Math.round(item.progress * 100)}
            aria-label={`Upload progress for ${item.name}`}
          />
        ) : null}
        <p
          className={cn(
            'text-xs',
            item.status === 'failed' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {statusText(item)}
        </p>
      </div>
      {isCancelable(item) ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Cancel upload of ${item.name}`}
          onClick={() => uploadManager.cancel(item.id)}
        >
          <X aria-hidden="true" />
        </Button>
      ) : isRetryable(item) ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Retry upload of ${item.name}`}
          onClick={() => uploadManager.retry(item.id)}
        >
          <RotateCcw aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  )
}

/** Floating bottom-right card listing uploads. Opened from the top-bar indicator. */
export function UploadPanel() {
  const state = useUploadState()
  const { active } = overallProgress(state)
  if (!state.panelOpen || state.items.length === 0) return null

  const finished = state.items.length - active
  const title =
    active > 0
      ? `Uploading ${active} ${active === 1 ? 'file' : 'files'}`
      : `${finished} ${finished === 1 ? 'upload' : 'uploads'} finished`

  return (
    <section
      id={UPLOAD_PANEL_ID}
      aria-label="Uploads"
      className="fixed right-4 bottom-4 left-4 z-40 flex max-h-[60svh] flex-col overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-xl sm:left-auto sm:w-96"
    >
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <h2 className="flex-1 truncate text-sm font-semibold">{title}</h2>
        {finished > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => uploadManager.clearFinished()}>
            Clear finished
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Hide uploads panel"
          onClick={() => uploadManager.setPanelOpen(false)}
        >
          <ChevronDown aria-hidden="true" />
        </Button>
      </header>
      <ul aria-label="Upload queue" className="divide-y overflow-y-auto">
        {state.items.map((item) => (
          <UploadRow key={item.id} item={item} />
        ))}
      </ul>
    </section>
  )
}
