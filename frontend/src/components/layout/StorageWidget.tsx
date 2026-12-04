import { Cloud } from 'lucide-react'
import { Link } from 'react-router'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { useStorageUsage } from '@/hooks/useStorageUsage'
import { formatBytes } from '@/utils/formatBytes'
import { usagePercent } from '@/utils/usage'

export function StorageWidget({ onNavigate }: { onNavigate?: () => void }) {
  const { data, isPending, isError } = useStorageUsage()

  return (
    <section aria-labelledby="storage-widget-title" className="space-y-2 px-2">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Cloud aria-hidden="true" className="size-4 text-muted-foreground" />
        <h2 id="storage-widget-title">Storage</h2>
      </div>
      {isPending ? (
        <div role="status" aria-label="Loading storage usage" className="space-y-2">
          <Skeleton className="h-1.5 w-full" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ) : isError || !data ? (
        <>
          <Progress value={null} aria-label="Storage usage unavailable" className="h-1.5" />
          <p className="text-xs text-muted-foreground">
            <span aria-hidden="true">— </span>Storage usage unavailable
          </p>
        </>
      ) : (
        <>
          <Progress
            value={usagePercent(data.usedBytes, data.limitBytes)}
            aria-label="Storage usage"
            className="h-1.5"
          />
          <p className="text-xs text-muted-foreground">
            {formatBytes(data.usedBytes)} of {formatBytes(data.limitBytes)} used
          </p>
        </>
      )}
      <Link
        to="/storage"
        onClick={onNavigate}
        className="inline-block rounded text-xs font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Storage details
      </Link>
    </section>
  )
}
