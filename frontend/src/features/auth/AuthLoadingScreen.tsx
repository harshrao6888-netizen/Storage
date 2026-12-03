import { Loader2 } from 'lucide-react'

/** Full-screen placeholder while the session is checked. Renders no private content. */
export function AuthLoadingScreen() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="flex min-h-svh w-full items-center justify-center bg-background p-6"
    >
      <div className="flex flex-col items-center gap-3 text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-6 animate-spin" />
        <span className="text-sm">Checking your session…</span>
      </div>
    </div>
  )
}
