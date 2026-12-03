import { File, FileText, Image, Music, Video, type LucideProps } from 'lucide-react'
import { fileIconKind } from '@/features/files/file-display'
import type { FileDto } from '@/types/api'

type FileTypeIconProps = LucideProps & { file: Pick<FileDto, 'mimeType' | 'category'> }

/** Decorative type icon (lucide) for a file. */
export function FileTypeIcon({ file, ...props }: FileTypeIconProps) {
  switch (fileIconKind(file)) {
    case 'image':
      return <Image aria-hidden="true" {...props} />
    case 'video':
      return <Video aria-hidden="true" {...props} />
    case 'audio':
      return <Music aria-hidden="true" {...props} />
    case 'document':
      return <FileText aria-hidden="true" {...props} />
    default:
      return <File aria-hidden="true" {...props} />
  }
}
