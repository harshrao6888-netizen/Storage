import {
  Download,
  Eye,
  FolderInput,
  FolderOpen,
  MoreVertical,
  PenLine,
  Star,
  StarOff,
  Trash2,
} from 'lucide-react'
import type { ComponentType, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { itemName, type DriveItem } from '@/features/drive/drive-item'
import { useItemActions } from '@/features/drive/item-actions-context'
import { cn } from '@/lib/utils'

interface MenuItemProps {
  onSelect?: (event: Event) => void
  variant?: 'default' | 'destructive'
  children?: ReactNode
}

interface MenuParts {
  Item: ComponentType<MenuItemProps>
  Separator: ComponentType
}

function ItemMenuEntries({
  item,
  onOpen,
  parts: { Item, Separator },
}: {
  item: DriveItem
  onOpen: () => void
  parts: MenuParts
}) {
  const actions = useItemActions()
  const file = item.kind === 'file' ? item.file : null
  return (
    <>
      <Item onSelect={onOpen}>
        {file ? <Eye aria-hidden="true" /> : <FolderOpen aria-hidden="true" />}
        {file ? 'Preview' : 'Open'}
      </Item>
      {file ? (
        <Item onSelect={() => actions.download(file)}>
          <Download aria-hidden="true" />
          Download
        </Item>
      ) : null}
      <Item onSelect={() => actions.rename(item)}>
        <PenLine aria-hidden="true" />
        Rename
      </Item>
      <Item onSelect={() => actions.move([item])}>
        <FolderInput aria-hidden="true" />
        Move to…
      </Item>
      {file ? (
        <Item onSelect={() => void actions.setStarred([file], !file.isStarred)}>
          {file.isStarred ? <StarOff aria-hidden="true" /> : <Star aria-hidden="true" />}
          {file.isStarred ? 'Remove star' : 'Star'}
        </Item>
      ) : null}
      <Separator />
      <Item variant="destructive" onSelect={() => void actions.trash([item])}>
        <Trash2 aria-hidden="true" />
        Move to trash
      </Item>
    </>
  )
}

const dropdownParts: MenuParts = { Item: DropdownMenuItem, Separator: DropdownMenuSeparator }
const contextParts: MenuParts = { Item: ContextMenuItem, Separator: ContextMenuSeparator }

/** The visible "⋮" actions button for an item. */
export function ItemMenuButton({
  item,
  onOpen,
  className,
}: {
  item: DriveItem
  onOpen: () => void
  className?: string
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Actions for ${itemName(item)}`}
          className={cn('shrink-0', className)}
        >
          <MoreVertical aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <ItemMenuEntries item={item} onOpen={onOpen} parts={dropdownParts} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Right-click menu content for an item (place inside a <ContextMenu>). */
export function ItemContextMenuContent({ item, onOpen }: { item: DriveItem; onOpen: () => void }) {
  return (
    <ContextMenuContent className="w-48">
      <ItemMenuEntries item={item} onOpen={onOpen} parts={contextParts} />
    </ContextMenuContent>
  )
}
