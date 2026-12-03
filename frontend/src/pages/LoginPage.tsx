import { CircleAlert, LogIn } from 'lucide-react'
import { Navigate, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { AuthCard } from '@/features/auth/AuthCard'
import { AuthLoadingScreen } from '@/features/auth/AuthLoadingScreen'
import { useAuth } from '@/hooks/useAuth'
import { usePageTitle } from '@/hooks/usePageTitle'
import { buildLoginUrl } from '@/services/auth'
import { sanitizeReturnTo } from '@/utils/returnTo'

const GENERIC_ERROR = 'Sign-in failed. Please try again.'

/** Fixed messages only — the raw `error` query value is never rendered. */
const ERROR_MESSAGES: Record<string, string> = {
  login_failed: GENERIC_ERROR,
  access_denied: 'This account is not authorized to use this drive.',
}

function errorMessage(code: string | null): string | null {
  if (!code) return null
  return Object.hasOwn(ERROR_MESSAGES, code) ? ERROR_MESSAGES[code] : GENERIC_ERROR
}

export function LoginPage() {
  usePageTitle('Sign in')
  const { status } = useAuth()
  const [searchParams] = useSearchParams()
  const returnTo = sanitizeReturnTo(searchParams.get('returnTo'))
  const error = errorMessage(searchParams.get('error'))

  if (status === 'loading') return <AuthLoadingScreen />
  if (status === 'authenticated') return <Navigate to={returnTo} replace />

  return (
    <AuthCard title="Sign in" description="Sign in to access your private drive.">
      {error ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      <Button asChild size="lg" className="w-full">
        <a href={buildLoginUrl(returnTo)}>
          <LogIn aria-hidden="true" />
          Sign in
        </a>
      </Button>
      <p className="mt-4 text-center text-xs text-muted-foreground">
        Password reset and multi-factor authentication are handled on the secure sign-in page.
      </p>
    </AuthCard>
  )
}
