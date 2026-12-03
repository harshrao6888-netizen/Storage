import { HardDrive } from 'lucide-react'
import { Link } from 'react-router'
import { cn } from '@/lib/utils'

export function AppLogo({
  className,
  onNavigate,
}: {
  className?: string
  onNavigate?: () => void
}) {
  return (
    <Link
      to="/"
      onClick={onNavigate}
      className={cn(
        'flex items-center gap-2.5 rounded-lg px-2 py-1.5 font-semibold tracking-tight text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm"
      >
        <HardDrive className="size-4" />
      </span>
      <span className="text-base">Personal Drive</span>
    </Link>
  )
}
