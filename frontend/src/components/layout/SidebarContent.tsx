import { AppLogo } from '@/components/layout/AppLogo'
import { NewMenu } from '@/components/layout/NewMenu'
import { SidebarNav } from '@/components/layout/SidebarNav'
import { StorageWidget } from '@/components/layout/StorageWidget'
import { ScrollArea } from '@/components/ui/scroll-area'

export function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 py-4">
      <div className="px-3">
        <AppLogo onNavigate={onNavigate} />
      </div>
      <div className="px-3">
        <NewMenu />
      </div>
      <ScrollArea className="min-h-0 flex-1 px-3">
        <SidebarNav onNavigate={onNavigate} />
      </ScrollArea>
      <div className="border-t border-sidebar-border px-3 pt-4">
        <StorageWidget onNavigate={onNavigate} />
      </div>
    </div>
  )
}
