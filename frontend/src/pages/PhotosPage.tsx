import { Image } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { FileBrowser } from '@/features/files/FileBrowser'

export function PhotosPage() {
  return (
    <>
      <PageHeader title="Photos" description="Your photo library." />
      <FileBrowser
        category="photo"
        order="desc"
        emptyIcon={Image}
        emptyTitle="No photos yet"
        emptyDescription="Photos you upload will be shown here."
      />
    </>
  )
}
