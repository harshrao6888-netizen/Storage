import { FolderPlus, Plus, Upload } from 'lucide-react'
import { useRef, type ChangeEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useItemActions } from '@/features/drive/item-actions-context'
import { useCurrentFolderId } from '@/features/drive/useCurrentFolderId'
import { useUploadPolicy } from '@/features/uploads/hooks'
import { buildAcceptAttribute } from '@/features/uploads/policy'
import { uploadManager } from '@/features/uploads/upload-manager'

export function NewMenu() {
  const inputRef = useRef<HTMLInputElement>(null)
  const { data: policy } = useUploadPolicy()
  const accept = buildAcceptAttribute(policy)
  const folderId = useCurrentFolderId()
  const actions = useItemActions()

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
        accept={accept}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="upload-input"
        onChange={onFilesChosen}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="lg" className="h-10 w-full justify-start gap-2 rounded-xl px-4 shadow-sm">
            <Plus aria-hidden="true" />
            New
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuLabel className="text-xs text-muted-foreground">Create</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => inputRef.current?.click()}>
            <Upload aria-hidden="true" />
            Upload files
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.createFolder(folderId)}>
            <FolderPlus aria-hidden="true" />
            New folder
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
