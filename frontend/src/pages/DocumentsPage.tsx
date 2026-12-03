import { FileText } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { FileBrowser } from '@/features/files/FileBrowser'

export function DocumentsPage() {
  return (
    <>
      <PageHeader title="Documents" description="PDFs, text files and other documents." />
      <FileBrowser
        category="document"
        order="desc"
        emptyIcon={FileText}
        emptyTitle="No documents yet"
        emptyDescription="Documents you upload will be shown here."
      />
    </>
  )
}
