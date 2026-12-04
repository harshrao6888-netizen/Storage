import { useState } from 'react'
import { FileTypeIcon } from '@/features/files/FileTypeIcon'
import { cn } from '@/lib/utils'
import { fileThumbnailUrl } from '@/services/files'
import type { FileDto } from '@/types/api'

interface FileThumbnailProps {
  file: Pick<FileDto, 'id' | 'hasThumbnail' | 'mimeType' | 'category'>
  /** Classes for the image / placeholder box (size, rounding, aspect). */
  className?: string
  iconClassName?: string
}

/**
 * Lazy thumbnail through the same-origin redirect endpoint, or a type icon
 * placeholder when there is none (or it fails to load). Decorative: the file
 * name is always shown as text next to it.
 */
export function FileThumbnail({ file, className, iconClassName }: FileThumbnailProps) {
  const [failedId, setFailedId] = useState<string | null>(null)
  if (file.hasThumbnail && failedId !== file.id) {
    return (
      <img
        src={fileThumbnailUrl(file.id)}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        draggable={false}
        onError={() => setFailedId(file.id)}
        className={cn('object-cover', className)}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      data-testid="thumbnail-placeholder"
      className={cn('flex items-center justify-center bg-muted text-muted-foreground', className)}
    >
      <FileTypeIcon file={file} className={iconClassName} strokeWidth={1.5} />
    </span>
  )
}
