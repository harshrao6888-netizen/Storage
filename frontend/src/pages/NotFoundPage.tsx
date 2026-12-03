import { FileQuestion } from 'lucide-react'
import { Link } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'

export function NotFoundPage() {
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState
        icon={FileQuestion}
        title="This page doesn’t exist"
        description="The link may be broken or the page may have moved."
      >
        <Button asChild variant="outline" className="mt-2">
          <Link to="/">Go to Home</Link>
        </Button>
      </EmptyState>
    </>
  )
}
