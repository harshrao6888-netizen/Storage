import { Video } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { MediaLibrary } from '@/features/media/MediaLibrary'

export function VideosPage() {
  return (
    <>
      <PageHeader title="Videos" description="Your video library." />
      <MediaLibrary
        variant="video"
        emptyIcon={Video}
        emptyTitle="No videos yet"
        emptyDescription="Videos you upload will be shown here."
      />
    </>
  )
}
