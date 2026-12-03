import { HardDrive } from 'lucide-react'
import type { ReactNode } from 'react'
import { APP_NAME } from '@/hooks/usePageTitle'

/** Centered card used by the public (shell-less) authentication pages. */
export function AuthCard({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <main className="flex min-h-svh w-full items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border bg-card p-6 text-card-foreground shadow-sm sm:p-8">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <span
            aria-hidden="true"
            className="flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm"
          >
            <HardDrive className="size-6" />
          </span>
          <p className="text-sm font-semibold tracking-tight text-muted-foreground">{APP_NAME}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {children}
      </div>
    </main>
  )
}
