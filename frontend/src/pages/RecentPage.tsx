import { Clock } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { FileBrowser } from '@/features/files/FileBrowser'

export function RecentPage() {
  return (
    <>
      <PageHeader title="Recent" description="Files you have recently uploaded or changed." />
      <FileBrowser
        source="recent"
        emptyIcon={Clock}
        emptyTitle="No recent activity"
        emptyDescription="Files you upload or change will appear here."
      />
    </>
  )
}
