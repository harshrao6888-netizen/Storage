import { fileTypeLabel, formatDate } from '@/features/files/file-display'
import { durationLabel, formatDimensions, formatDuration } from '@/features/media/media-format'
import type { FileDto } from '@/types/api'
import { formatBytes } from '@/utils/formatBytes'

/** Name, size, type, upload date and (when known) dimensions / duration. */
export function MediaDetails({ file }: { file: FileDto }) {
  const dimensions = formatDimensions(file)
  const duration = formatDuration(file.durationSec)
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      <dt className="opacity-70">Name</dt>
      <dd className="min-w-0 break-words">{file.name}</dd>
      <dt className="opacity-70">Type</dt>
      <dd>{fileTypeLabel(file)}</dd>
      <dt className="opacity-70">Size</dt>
      <dd>{formatBytes(file.sizeBytes)}</dd>
      <dt className="opacity-70">Uploaded</dt>
      <dd>{formatDate(file.createdAt, true)}</dd>
      {dimensions ? (
        <>
          <dt className="opacity-70">Dimensions</dt>
          <dd>{dimensions}</dd>
        </>
      ) : null}
      {duration ? (
        <>
          <dt className="opacity-70">Duration</dt>
          <dd>
            <span aria-hidden="true">{duration}</span>
            <span className="sr-only">{durationLabel(file.durationSec)}</span>
          </dd>
        </>
      ) : null}
    </dl>
  )
}
