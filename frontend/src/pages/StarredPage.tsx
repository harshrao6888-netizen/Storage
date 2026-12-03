import { Star } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'

export function StarredPage() {
  return (
    <>
      <PageHeader title="Starred" description="Files and folders you have starred." />
      <EmptyState
        icon={Star}
        title="Nothing starred"
        description="Star files and folders to find them quickly here."
      />
    </>
  )
}
