import { Star } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { FileBrowser } from '@/features/files/FileBrowser'

export function StarredPage() {
  return (
    <>
      <PageHeader title="Starred" description="Files you have starred." />
      <FileBrowser
        source="starred"
        emptyIcon={Star}
        emptyTitle="Nothing starred"
        emptyDescription="Star files to find them quickly here."
      />
    </>
  )
}
