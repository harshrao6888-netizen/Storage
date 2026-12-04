import { Download, Info, Star, X } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import type { KeyboardEvent, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { MediaDetails } from '@/features/media/MediaDetails'
import { cn } from '@/lib/utils'
import type { FileDto } from '@/types/api'

interface MediaShellProps {
  file: FileDto | undefined
  onClose: () => void
  /** Short instruction for screen readers (dialog description). */
  description: string
  /** Extra toolbar buttons (e.g. zoom controls), shown before the common ones. */
  toolbar?: ReactNode
  detailsOpen: boolean
  onDetailsOpenChange: (open: boolean) => void
  onToggleStar: (file: FileDto) => void
  onDownload: (file: FileDto) => void
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
  children: ReactNode
}

/** Dark toolbar button with a ≥ 40px touch target. */
export function ShellButton({
  label,
  pressed,
  onClick,
  disabled,
  children,
  className,
}: {
  label: string
  pressed?: boolean
  onClick: () => void
  disabled?: boolean
  children: ReactNode
  className?: string
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'size-10 text-white hover:bg-white/15 hover:text-white focus-visible:ring-white/60 aria-pressed:bg-white/20 [&_svg:not([class*=size-])]:size-5',
        className,
      )}
    >
      {children}
    </Button>
  )
}

/**
 * Full-screen dark dialog used by the photo viewer and the video player.
 * Radix traps focus, restores it on close and closes on Escape. Respects
 * safe-area insets on notched phones.
 */
export function MediaShell({
  file,
  onClose,
  description,
  toolbar,
  detailsOpen,
  onDetailsOpenChange,
  onToggleStar,
  onDownload,
  onKeyDown,
  children,
}: MediaShellProps) {
  return (
    <DialogPrimitive.Root open={file !== undefined} onOpenChange={(open) => !open && onClose()}>
      {file ? (
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black" />
          <DialogPrimitive.Content
            onKeyDown={onKeyDown}
            className="fixed inset-0 z-50 flex flex-col bg-black text-white outline-none pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
          >
            <div className="flex min-h-14 shrink-0 items-center gap-1 bg-black/80 px-2">
              <ShellButton label="Close" onClick={onClose}>
                <X aria-hidden="true" />
              </ShellButton>
              <DialogPrimitive.Title
                className="min-w-0 flex-1 truncate px-1 text-sm font-medium"
                title={file.name}
              >
                {file.name}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">
                {description}
              </DialogPrimitive.Description>
              <div className="flex shrink-0 items-center">
                {toolbar}
                <ShellButton
                  label={file.isStarred ? 'Remove star' : 'Star'}
                  pressed={file.isStarred}
                  onClick={() => onToggleStar(file)}
                >
                  <Star
                    aria-hidden="true"
                    className={file.isStarred ? 'fill-current text-amber-400' : undefined}
                  />
                </ShellButton>
                <ShellButton
                  label="Details"
                  pressed={detailsOpen}
                  onClick={() => onDetailsOpenChange(!detailsOpen)}
                >
                  <Info aria-hidden="true" />
                </ShellButton>
                <ShellButton label="Download" onClick={() => onDownload(file)}>
                  <Download aria-hidden="true" />
                </ShellButton>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col md:flex-row">
              <div className="relative min-h-0 min-w-0 flex-1">{children}</div>
              {detailsOpen ? (
                <section
                  aria-label="Details"
                  className="max-h-[40svh] shrink-0 overflow-y-auto border-t border-white/15 bg-neutral-950 p-4 md:max-h-none md:w-80 md:border-t-0 md:border-l"
                >
                  <h2 className="mb-3 text-sm font-semibold">Details</h2>
                  <MediaDetails file={file} />
                </section>
              ) : null}
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      ) : null}
    </DialogPrimitive.Root>
  )
}
