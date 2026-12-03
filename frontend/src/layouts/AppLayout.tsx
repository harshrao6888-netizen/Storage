import { useState } from 'react'
import { Outlet } from 'react-router'
import { SidebarContent } from '@/components/layout/SidebarContent'
import { TopBar } from '@/components/layout/TopBar'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { ItemActionsProvider } from '@/features/drive/ItemActionsProvider'
import { UploadDropZone } from '@/features/uploads/UploadDropZone'
import { UploadEvents } from '@/features/uploads/UploadEvents'
import { UploadPanel } from '@/features/uploads/UploadPanel'

export function AppLayout() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const closeMobileNav = () => setMobileNavOpen(false)

  return (
    <ItemActionsProvider>
      <div className="flex min-h-svh w-full">
        <a
          href="#main-content"
          className="sr-only z-50 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Skip to content
        </a>

        {/* Desktop / tablet sidebar */}
        <aside
          aria-label="Sidebar"
          className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:block"
        >
          <SidebarContent />
        </aside>

        {/* Mobile navigation drawer */}
        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetContent
            side="left"
            className="w-72 max-w-[85vw] gap-0 bg-sidebar p-0 text-sidebar-foreground md:hidden"
          >
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <SheetDescription className="sr-only">
              Main navigation for Personal Drive
            </SheetDescription>
            <SidebarContent onNavigate={closeMobileNav} />
          </SheetContent>
        </Sheet>

        <div className="flex min-w-0 flex-1 flex-col md:pl-64">
          <TopBar onOpenNavigation={() => setMobileNavOpen(true)} />
          <main
            id="main-content"
            tabIndex={-1}
            className="min-w-0 flex-1 px-4 py-6 outline-none sm:px-6 md:px-8 md:py-8"
          >
            <UploadDropZone>
              <div className="mx-auto w-full max-w-6xl">
                <Outlet />
              </div>
            </UploadDropZone>
          </main>
        </div>

        <UploadPanel />
        <UploadEvents />
      </div>
    </ItemActionsProvider>
  )
}
