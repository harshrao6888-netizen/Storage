import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useBackendHealth } from '@/hooks/useBackendHealth'
import { cn } from '@/lib/utils'

export function BackendStatus() {
  const { isPending, isSuccess, isFetching, refetch } = useBackendHealth()

  const state = isPending ? 'checking' : isSuccess ? 'online' : 'offline'
  const label = { checking: 'Checking…', online: 'Online', offline: 'Offline' }[state]

  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="flex items-center gap-2 text-sm" role="status" aria-live="polite">
        <span
          aria-hidden="true"
          className={cn(
            'size-2.5 rounded-full',
            state === 'online' && 'bg-emerald-500',
            state === 'offline' && 'bg-destructive',
            state === 'checking' && 'bg-muted-foreground/50',
          )}
        />
        <span>
          Backend: <span className="font-medium">{label}</span>
        </span>
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={() => void refetch()}
        disabled={isFetching}
        aria-label="Re-check backend status"
      >
        <RefreshCw aria-hidden="true" className={cn(isFetching && 'animate-spin')} />
        Re-check
      </Button>
    </div>
  )
}
