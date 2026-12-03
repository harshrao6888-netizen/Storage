import { Upload } from 'lucide-react'
import { useRef, type ChangeEvent } from 'react'
import { Button } from '@/components/ui/button'
import { useUploadPolicy } from '@/features/uploads/hooks'
import { buildAcceptAttribute } from '@/features/uploads/policy'
import { uploadManager } from '@/features/uploads/upload-manager'

interface UploadButtonProps {
  /** Destination folder ('ROOT' or a folder id). */
  folderId: string
  /** Folder name shown to the user, so the destination is never ambiguous. */
  folderName: string
  variant?: 'default' | 'outline'
}

/**
 * Visible "Upload files" button that uploads into a specific, named folder.
 * On mobile the file picker offers the photo/video gallery.
 */
export function UploadButton({ folderId, folderName, variant = 'default' }: UploadButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const { data: policy } = useUploadPolicy()

  const onFilesChosen = (event: ChangeEvent<HTMLInputElement>) => {
    const { files } = event.target
    if (files && files.length > 0) uploadManager.addFiles(Array.from(files), folderId)
    // Allow choosing the same file again later.
    event.target.value = ''
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={buildAcceptAttribute(policy)}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="folder-upload-input"
        onChange={onFilesChosen}
      />
      <Button
        variant={variant}
        onClick={() => inputRef.current?.click()}
        aria-label={`Upload files to ${folderName}`}
        title={`Upload files to ${folderName}`}
      >
        <Upload aria-hidden="true" />
        Upload files
      </Button>
    </>
  )
}
