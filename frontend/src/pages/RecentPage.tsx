import { Clock } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { FileBrowser } from '@/features/files/FileBrowser'

export function RecentPage() {
  return (
    <>
      <PageHeader title="Recent" description="Files you have uploaded recently." />
      <FileBrowser
        sort="date"
        order="desc"
        emptyIcon={Clock}
        emptyTitle="No recent activity"
        emptyDescription="Files you upload will appear here."
      />
    </>
  )
}
