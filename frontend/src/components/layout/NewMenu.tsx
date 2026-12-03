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
import { useUploadPolicy } from '@/features/uploads/hooks'
import { buildAcceptAttribute } from '@/features/uploads/policy'
import { uploadManager } from '@/features/uploads/upload-manager'

const LATER = 'Available in a later phase'

export function NewMenu() {
  const inputRef = useRef<HTMLInputElement>(null)
  const { data: policy } = useUploadPolicy()
  const accept = buildAcceptAttribute(policy)

  const onFilesChosen = (event: ChangeEvent<HTMLInputElement>) => {
    const { files } = event.target
    if (files && files.length > 0) uploadManager.addFiles(Array.from(files))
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
          <DropdownMenuItem disabled aria-description={LATER}>
            <FolderPlus aria-hidden="true" />
            <span className="flex flex-col">
              <span>New folder</span>
              <span className="text-xs text-muted-foreground">{LATER}</span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
