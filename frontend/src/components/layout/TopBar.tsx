import { Menu, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ThemeToggle } from '@/components/layout/ThemeToggle'
import { UploadIndicator } from '@/components/layout/UploadIndicator'
import { UserMenu } from '@/components/layout/UserMenu'
import { ViewModeToggle } from '@/components/layout/ViewModeToggle'

export function TopBar({ onOpenNavigation }: { onOpenNavigation: () => void }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-1 border-b bg-background/85 px-3 backdrop-blur supports-backdrop-filter:bg-background/70 sm:gap-2 md:h-16 md:px-6">
      <Button
        variant="ghost"
        size="icon"
        className="md:hidden"
        aria-label="Open navigation menu"
        onClick={onOpenNavigation}
      >
        <Menu aria-hidden="true" />
      </Button>

      <form
        role="search"
        className="relative min-w-0 flex-1 md:max-w-xl"
        onSubmit={(e) => e.preventDefault()}
      >
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          disabled
          placeholder="Search in Drive"
          aria-label="Search in Drive (available in a later phase)"
          className="h-9 rounded-full bg-muted/60 pl-9 md:h-10"
        />
      </form>

      <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
        <UploadIndicator />
        <ViewModeToggle />
        <ThemeToggle />
        <div className="ml-1">
          <UserMenu />
        </div>
      </div>
    </header>
  )
}
