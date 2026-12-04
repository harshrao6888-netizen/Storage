import { ChevronLeft, ChevronRight, Download, ZoomIn, ZoomOut, Maximize } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { useItemActions } from '@/features/drive/item-actions-context'
import { previewKind } from '@/features/files/file-display'
import { FileThumbnail } from '@/features/media/FileThumbnail'
import { MediaShell, ShellButton } from '@/features/media/MediaShell'
import { MAX_ZOOM, useZoomPan } from '@/features/media/useZoomPan'
import { filePreviewUrl } from '@/services/files'
import type { FileDto } from '@/types/api'

interface PhotoViewerProps {
  files: readonly FileDto[]
  /** Index of the open photo, or -1 when closed. */
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  /** Called when the last loaded photo is shown (load the next page). */
  onReachEnd?: () => void
}

function isFormField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  )
}

function Unavailable({ file, onDownload }: { file: FileDto; onDownload: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <FileThumbnail
        file={file}
        className="size-48 max-w-full rounded-xl bg-white/10 text-white/70"
        iconClassName="size-12"
      />
      <p className="text-sm text-white/80">Preview not available.</p>
      <Button variant="secondary" onClick={onDownload}>
        <Download aria-hidden="true" />
        Download
      </Button>
    </div>
  )
}

/**
 * Full-screen photo viewer: previous/next (buttons, arrow keys, swipe), zoom
 * (buttons, +/−/0 keys, double-click/tap, ctrl+wheel) with drag-to-pan,
 * star, details and download.
 */
export function PhotoViewer({
  files,
  index,
  onIndexChange,
  onClose,
  onReachEnd,
}: PhotoViewerProps) {
  const actions = useItemActions()
  const file = index >= 0 ? files[index] : undefined
  const hasPrev = index > 0
  const hasNext = index >= 0 && index < files.length - 1
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [failedId, setFailedId] = useState<string | null>(null)

  const go = (direction: 'prev' | 'next') => {
    if (direction === 'prev' && hasPrev) onIndexChange(index - 1)
    if (direction === 'next' && hasNext) onIndexChange(index + 1)
  }
  const { scale, offset, zoomed, zoomIn, zoomOut, reset, bindStage, handlers } = useZoomPan(
    file?.id ?? '',
    go,
  )

  const atEnd = index >= 0 && index === files.length - 1
  useEffect(() => {
    if (atEnd) onReachEnd?.()
  }, [atEnd, onReachEnd])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isFormField(event.target) || event.altKey || event.metaKey || event.ctrlKey) return
    switch (event.key) {
      case 'ArrowLeft':
        if (!hasPrev) return
        go('prev')
        break
      case 'ArrowRight':
        if (!hasNext) return
        go('next')
        break
      case '+':
      case '=':
        zoomIn()
        break
      case '-':
        zoomOut()
        break
      case '0':
        reset()
        break
      default:
        return
    }
    event.preventDefault()
  }

  const showImage = file !== undefined && previewKind(file) === 'image' && failedId !== file.id

  return (
    <MediaShell
      file={file}
      onClose={onClose}
      description="Photo viewer. Use the left and right arrow keys to move between photos, plus and minus to zoom."
      detailsOpen={detailsOpen}
      onDetailsOpenChange={setDetailsOpen}
      onToggleStar={(f) => void actions.setStarred([f], !f.isStarred)}
      onDownload={(f) => actions.download(f)}
      onKeyDown={onKeyDown}
      toolbar={
        showImage ? (
          <>
            <ShellButton label="Zoom out" onClick={zoomOut} disabled={!zoomed}>
              <ZoomOut aria-hidden="true" />
            </ShellButton>
            <ShellButton label="Zoom in" onClick={zoomIn} disabled={scale >= MAX_ZOOM}>
              <ZoomIn aria-hidden="true" />
            </ShellButton>
            <ShellButton
              label="Reset zoom"
              onClick={reset}
              disabled={!zoomed}
              className="hidden sm:inline-flex"
            >
              <Maximize aria-hidden="true" />
            </ShellButton>
          </>
        ) : null
      }
    >
      {file ? (
        <>
          <div
            ref={bindStage}
            data-testid="photo-stage"
            {...handlers}
            className="flex h-full w-full touch-none items-center justify-center overflow-hidden select-none"
            style={{ cursor: zoomed ? 'grab' : 'zoom-in' }}
          >
            {showImage ? (
              <img
                key={file.id}
                src={filePreviewUrl(file.id)}
                alt={file.name}
                referrerPolicy="no-referrer"
                decoding="async"
                draggable={false}
                onError={() => setFailedId(file.id)}
                data-zoom={scale}
                className="max-h-full max-w-full object-contain transition-transform duration-100 will-change-transform"
                style={{
                  transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
                }}
              />
            ) : (
              <Unavailable file={file} onDownload={() => actions.download(file)} />
            )}
          </div>

          <p className="sr-only" aria-live="polite">
            {`Photo ${index + 1} of ${files.length}${zoomed ? `, zoom ${Math.round(scale * 100)}%` : ''}`}
          </p>

          {hasPrev ? (
            <ShellButton
              label="Previous photo"
              onClick={() => go('prev')}
              className="absolute top-1/2 left-2 size-11 -translate-y-1/2 rounded-full bg-black/50"
            >
              <ChevronLeft aria-hidden="true" />
            </ShellButton>
          ) : null}
          {hasNext ? (
            <ShellButton
              label="Next photo"
              onClick={() => go('next')}
              className="absolute top-1/2 right-2 size-11 -translate-y-1/2 rounded-full bg-black/50"
            >
              <ChevronRight aria-hidden="true" />
            </ShellButton>
          ) : null}
        </>
      ) : null}
    </MediaShell>
  )
}
