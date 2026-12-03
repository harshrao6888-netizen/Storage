import { LogIn } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AuthCard } from '@/features/auth/AuthCard'
import { usePageTitle } from '@/hooks/usePageTitle'
import { buildLoginUrl } from '@/services/auth'

export function SignedOutPage() {
  usePageTitle('Signed out')
  return (
    <AuthCard
      title="You have been signed out."
      description="Your session has ended on this device."
    >
      <Button asChild size="lg" className="w-full">
        <a href={buildLoginUrl('/')}>
          <LogIn aria-hidden="true" />
          Sign in again
        </a>
      </Button>
    </AuthCard>
  )
}
