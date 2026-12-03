import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { AuthLoadingScreen } from '@/features/auth/AuthLoadingScreen'
import { useAuth } from '@/hooks/useAuth'

/** Gate for every private route. There is intentionally no bypass. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth()
  const location = useLocation()

  if (status === 'loading') return <AuthLoadingScreen />
  if (status !== 'authenticated') {
    const returnTo = `${location.pathname}${location.search}`
    return <Navigate to={`/login?returnTo=${encodeURIComponent(returnTo)}`} replace />
  }
  return children
}
