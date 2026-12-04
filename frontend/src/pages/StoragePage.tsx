import { AlertCircle } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { useStorageUsage } from '@/hooks/useStorageUsage'
import { formatBytes } from '@/utils/formatBytes'
import { usagePercent } from '@/utils/usage'

function percentLabel(value: number, total: number): string {
  const pct = usagePercent(value, total)
  if (pct === 0) return '0%'
  if (pct < 0.1) return '<0.1%'
  return `${pct.toFixed(pct < 10 ? 1 : 0).replace(/\.0$/, '')}%`
}

export function StoragePage() {
  const { data, isPending, isError, refetch } = useStorageUsage()

  if (isPending) {
    return (
      <>
        <PageHeader title="Storage" description="How your space is being used." />
        <div role="status" aria-label="Loading storage usage" className="space-y-3">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-48 w-full rounded-2xl" />
        </div>
      </>
    )
  }

  if (isError || !data) {
    return (
      <>
        <PageHeader title="Storage" description="How your space is being used." />
        <EmptyState
          icon={AlertCircle}
          title="Storage usage unavailable"
          description="Usage details could not be loaded."
        >
          <Button variant="outline" onClick={() => void refetch()}>
            Try again
          </Button>
        </EmptyState>
      </>
    )
  }

  const { breakdown } = data
  const segments = [
    { label: 'Photos', bytes: breakdown.photoBytes, color: 'bg-sky-500' },
    { label: 'Videos', bytes: breakdown.videoBytes, color: 'bg-violet-500' },
    { label: 'Documents', bytes: breakdown.documentBytes, color: 'bg-amber-500' },
    { label: 'Other', bytes: breakdown.otherBytes, color: 'bg-emerald-500' },
    { label: 'Trash', bytes: breakdown.trashBytes, color: 'bg-rose-500' },
  ]
  const totals: [string, number, string][] = [
    ['Total', data.limitBytes, 'Your storage limit'],
    ['Used', data.usedBytes, 'Includes items in trash'],
    ['Reserved', data.reservedBytes, 'Held for uploads in progress'],
    ['Available', data.availableBytes, 'Free for new uploads'],
  ]

  return (
    <>
      <PageHeader title="Storage" description="How your space is being used." />
      <div className="flex flex-col gap-6">
        <section
          aria-labelledby="storage-usage-title"
          className="space-y-4 rounded-2xl border bg-card p-5 md:p-6"
        >
          <h2 id="storage-usage-title" className="text-base font-semibold">
            Usage
          </h2>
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
          <dl className="grid grid-cols-2 gap-4 text-sm md:grid-cols-4">
            {totals.map(([label, value, hint]) => (
              <div key={label} className="space-y-0.5">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-base font-medium tabular-nums">{formatBytes(value)}</dd>
                <dd className="text-xs text-muted-foreground">{hint}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section
          aria-labelledby="storage-breakdown-title"
          className="space-y-4 rounded-2xl border bg-card p-5 md:p-6"
        >
          <h2 id="storage-breakdown-title" className="text-base font-semibold">
            Breakdown
          </h2>
          {/* Decorative: the list below carries the same values as text. */}
          <div aria-hidden="true" className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
            {segments.map((segment) => (
              <div
                key={segment.label}
                className={segment.color}
                style={{ width: `${usagePercent(segment.bytes, data.limitBytes)}%` }}
              />
            ))}
          </div>
          <ul aria-label="Storage by type" className="divide-y">
            {segments.map((segment) => (
              <li key={segment.label} className="flex items-center gap-3 py-2 text-sm">
                <span
                  aria-hidden="true"
                  className={`size-3 shrink-0 rounded-sm ${segment.color}`}
                />
                <span className="flex-1">{segment.label}</span>
                <span className="font-medium tabular-nums">{formatBytes(segment.bytes)}</span>
                <span className="w-14 text-right text-xs text-muted-foreground tabular-nums">
                  {percentLabel(segment.bytes, data.limitBytes)}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            Percentages are of your total storage limit. Items in trash still count toward your
            usage until they are deleted forever.
          </p>
        </section>
      </div>
    </>
  )
}
