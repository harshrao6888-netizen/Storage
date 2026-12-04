import { Image } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { MediaLibrary } from '@/features/media/MediaLibrary'

export function PhotosPage() {
  return (
    <>
      <PageHeader title="Photos" description="Your photo library." />
      <MediaLibrary
        variant="photo"
        emptyIcon={Image}
        emptyTitle="No photos yet"
        emptyDescription="Photos you upload will be shown here."
      />
    </>
  )
}
