import { Cloud } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { useStorageUsage } from '@/hooks/useStorageUsage'
import { formatBytes } from '@/utils/formatBytes'
import { usagePercent } from '@/utils/usage'

/** Storage card for the Home page: available, used and reserved space. */
export function StorageSummary() {
  const { data, isPending, isError } = useStorageUsage()

  if (isPending) {
    return (
      <div
        role="status"
        aria-label="Loading storage usage"
        className="space-y-3 rounded-2xl border bg-card/40 p-5"
      >
        <Skeleton className="h-2 w-full" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-1/3" />
      </div>
    )
  }

  if (isError || !data) {
    return (
      <EmptyState
        size="compact"
        headingLevel="h3"
        icon={Cloud}
        title="Storage usage unavailable"
        description="Usage details could not be loaded. Try again later."
      />
    )
  }

  const stats: [string, number][] = [
    ['Available', data.availableBytes],
    ['Used', data.usedBytes],
    ['Reserved', data.reservedBytes],
  ]

  return (
    <div className="space-y-4 rounded-2xl border bg-card/40 p-5">
      <div className="space-y-2">
        <p className="text-sm">
          <span className="font-medium">{formatBytes(data.usedBytes)}</span>
          <span className="text-muted-foreground"> of {formatBytes(data.limitBytes)} used</span>
        </p>
        <Progress
          value={usagePercent(data.usedBytes, data.limitBytes)}
          aria-label="Storage usage"
          className="h-2"
        />
      </div>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        {stats.map(([label, value]) => (
          <div key={label} className="space-y-0.5">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{formatBytes(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
