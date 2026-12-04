import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FolderInput,
  PenLine,
  Star,
  Trash2,
} from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { fileItem } from '@/features/drive/drive-item'
import { useItemActions } from '@/features/drive/item-actions-context'
import { fileTypeLabel, formatDate, previewKind } from '@/features/files/file-display'
import { FileTypeIcon } from '@/features/files/FileTypeIcon'
import { filePreviewUrl } from '@/services/files'
import type { FileDto } from '@/types/api'
import { formatBytes } from '@/utils/formatBytes'

interface FilePreviewDialogProps {
  files: readonly FileDto[]
  /** Index of the open file in `files`, or -1 when closed. */
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
}

function MediaFallback({ file, message }: { file: FileDto; message: string }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <span
        aria-hidden="true"
        className="flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground"
      >
        <FileTypeIcon file={file} className="size-6" />
      </span>
      <p className="text-sm text-muted-foreground">{message}</p>
    </div>
  )
}

function VideoPreview({ file }: { file: FileDto }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <p role="alert" className="px-4 py-10 text-center text-sm text-muted-foreground">
        This video format can&apos;t be played in your browser. Download it instead.
      </p>
    )
  }
  return (
    <video
      controls
      playsInline
      preload="metadata"
      src={filePreviewUrl(file.id)}
      aria-label={file.name}
      onError={() => setFailed(true)}
      className="max-h-[60svh] w-full rounded-lg bg-black"
    />
  )
}

function PreviewBody({ file }: { file: FileDto }) {
  switch (previewKind(file)) {
    case 'image':
      return (
        <img
          src={filePreviewUrl(file.id)}
          alt={file.name}
          referrerPolicy="no-referrer"
          className="max-h-[60svh] w-full rounded-lg object-contain"
        />
      )
    case 'video':
      return <VideoPreview file={file} />
    case 'audio':
      return (
        <div className="px-2 py-8">
          <audio
            controls
            preload="metadata"
            src={filePreviewUrl(file.id)}
            aria-label={file.name}
            className="w-full"
          />
        </div>
      )
    case 'pdf':
      return (
        <div className="flex flex-col items-center gap-3 py-8">
          <MediaFallback file={file} message="PDFs open in a new tab." />
          <Button asChild variant="outline">
            <a href={filePreviewUrl(file.id)} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" />
              Open PDF
            </a>
          </Button>
        </div>
      )
    default:
      return <MediaFallback file={file} message="Preview not available for this file." />
  }
}

function isMediaOrInput(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLMediaElement ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  )
}

export function FilePreviewDialog({
  files,
  index,
  onIndexChange,
  onClose,
}: FilePreviewDialogProps) {
  const actions = useItemActions()
  const file = index >= 0 ? files[index] : undefined
  const hasPrev = index > 0
  const hasNext = index >= 0 && index < files.length - 1

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isMediaOrInput(event.target)) return
    if (event.key === 'ArrowLeft' && hasPrev) {
      event.preventDefault()
      onIndexChange(index - 1)
    } else if (event.key === 'ArrowRight' && hasNext) {
      event.preventDefault()
      onIndexChange(index + 1)
    }
  }

  return (
    <Dialog open={file !== undefined} onOpenChange={(open) => !open && onClose()}>
      {file ? (
        <DialogContent className="sm:max-w-3xl" onKeyDown={onKeyDown}>
          <DialogHeader>
            <DialogTitle className="truncate leading-snug" title={file.name}>
              {file.name}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Preview and details. Use the left and right arrow keys to move between files.
            </DialogDescription>
          </DialogHeader>

          {/* Keyed so per-file media state (e.g. a codec error) resets on navigation. */}
          <div key={file.id} className="flex min-h-40 items-center justify-center">
            <PreviewBody file={file} />
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Name</dt>
            <dd className="min-w-0 break-words">{file.name}</dd>
            <dt className="text-muted-foreground">Type</dt>
            <dd>{fileTypeLabel(file)}</dd>
            <dt className="text-muted-foreground">Size</dt>
            <dd>{formatBytes(file.sizeBytes)}</dd>
            <dt className="text-muted-foreground">Uploaded</dt>
            <dd>{formatDate(file.createdAt, true)}</dd>
          </dl>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1">
              <Button
                variant="outline"
                size="icon"
                aria-label="Previous file"
                disabled={!hasPrev}
                onClick={() => onIndexChange(index - 1)}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Next file"
                disabled={!hasNext}
                onClick={() => onIndexChange(index + 1)}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1">
              <Button
                variant="outline"
                size="icon"
                aria-label={file.isStarred ? 'Remove star' : 'Star'}
                aria-pressed={file.isStarred}
                title={file.isStarred ? 'Remove star' : 'Star'}
                onClick={() => void actions.setStarred([file], !file.isStarred)}
              >
                <Star aria-hidden="true" className={file.isStarred ? 'fill-current' : undefined} />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Rename"
                title="Rename"
                onClick={() => {
                  onClose()
                  actions.rename(fileItem(file))
                }}
              >
                <PenLine aria-hidden="true" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Move to…"
                title="Move to…"
                onClick={() => {
                  onClose()
                  actions.move([fileItem(file)])
                }}
              >
                <FolderInput aria-hidden="true" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Move to trash"
                title="Move to trash"
                onClick={() => {
                  onClose()
                  void actions.trash([fileItem(file)])
                }}
              >
                <Trash2 aria-hidden="true" />
              </Button>
              <Button onClick={() => actions.download(file)}>
                <Download aria-hidden="true" />
                Download
              </Button>
            </div>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
