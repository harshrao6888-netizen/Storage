import { Video } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { FileBrowser } from '@/features/files/FileBrowser'

export function VideosPage() {
  return (
    <>
      <PageHeader title="Videos" description="Your video library." />
      <FileBrowser
        category="video"
        order="desc"
        emptyIcon={Video}
        emptyTitle="No videos yet"
        emptyDescription="Videos you upload will be shown here."
      />
    </>
  )
}
