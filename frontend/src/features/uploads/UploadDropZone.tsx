import { CloudUpload } from 'lucide-react'
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { useCurrentFolderId } from '@/features/drive/useCurrentFolderId'
import { uploadManager } from '@/features/uploads/upload-manager'
import { ROOT_FOLDER_ID } from '@/types/api'

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

/**
 * Accepts files dropped anywhere inside it and queues them for upload.
 * Keyboard and screen-reader users upload through the New menu instead.
 */
export function UploadDropZone({ children }: { children: ReactNode }) {
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const folderId = useCurrentFolderId()

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    depth.current += 1
    setDragging(true)
  }

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return
    depth.current = Math.max(0, depth.current - 1)
    if (depth.current === 0) setDragging(false)
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    depth.current = 0
    setDragging(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length > 0) uploadManager.addFiles(files, folderId)
  }

  return (
    <div
      className="relative min-h-full"
      data-testid="upload-drop-zone"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {children}
      {dragging ? (
        <div
          role="status"
          aria-live="assertive"
          className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-background/85 text-center backdrop-blur-sm"
        >
          <CloudUpload aria-hidden="true" className="size-10 text-primary" />
          <p className="text-base font-medium">Drop files to upload</p>
          <p className="text-sm text-muted-foreground">
            {folderId === ROOT_FOLDER_ID
              ? 'They will be added to My Drive.'
              : 'They will be added to this folder.'}
          </p>
        </div>
      ) : null}
    </div>
  )
}
