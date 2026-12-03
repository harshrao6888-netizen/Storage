import { Trash2 } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'

export function TrashPage() {
  return (
    <>
      <PageHeader title="Trash" description="Items you have deleted." />
      <EmptyState
        icon={Trash2}
        title="Trash is empty"
        description="Deleted items will appear here before they are removed permanently."
      />
    </>
  )
}
