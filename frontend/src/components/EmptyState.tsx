import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface EmptyStateProps {
  icon: LucideIcon
  title: string
  description?: string
  /** Heading level for the title; defaults to h2. */
  headingLevel?: 'h2' | 'h3'
  size?: 'default' | 'compact'
  className?: string
  children?: ReactNode
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  headingLevel = 'h2',
  size = 'default',
  className,
  children,
}: EmptyStateProps) {
  const Heading = headingLevel
  const compact = size === 'compact'
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-2xl border border-dashed bg-card/40 text-center',
        compact ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-16 md:py-24',
        className,
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          'flex items-center justify-center rounded-full bg-muted text-muted-foreground',
          compact ? 'size-10' : 'size-14',
        )}
      >
        <Icon className={compact ? 'size-5' : 'size-6'} />
      </div>
      <Heading className={cn('font-medium text-foreground', compact ? 'text-sm' : 'text-base')}>
        {title}
      </Heading>
      {description ? (
        <p className={cn('max-w-sm text-muted-foreground', compact ? 'text-xs' : 'text-sm')}>
          {description}
        </p>
      ) : null}
      {children}
    </div>
  )
}
