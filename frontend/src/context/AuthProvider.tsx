import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AuthContext, sessionQueryKey, type AuthStatus } from '@/context/auth-context'
import { purgePrivateCacheEntries } from '@/features/pwa/caches'
import { cancelAllUploads } from '@/features/uploads/upload-manager'
import { ApiError, clearCsrfToken } from '@/services/api'
import { buildLoginUrl, getSession, isSafeLogoutUrl, postLogout } from '@/services/auth'
import { emitUnauthenticated, onUnauthenticated } from '@/services/auth-events'
import type { LogoutResponse } from '@/types/api'
import { assignLocation } from '@/utils/navigation'
import { revokeAllObjectUrls } from '@/utils/objectUrls'

const SESSION_STALE_TIME = 60_000
/** setTimeout overflows above ~24.8 days. */
const MAX_TIMEOUT = 2 ** 31 - 1
/** Small grace period so the re-check lands after the server-side expiry. */
const EXPIRY_GRACE_MS = 1_000

function currentPath(): string {
  return `${window.location.pathname}${window.location.search}`
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  // Set once the session is known to be gone; stops further probing until a
  // full-page login navigation reloads the app.
  const [sessionEnded, setSessionEnded] = useState(false)

  /** Remove every piece of private data held by the client. */
  const clearPrivateState = useCallback(() => {
    // Abort in-flight transfers and drop queued files before anything else.
    cancelAllUploads()
    queryClient.clear()
    clearCsrfToken()
    revokeAllObjectUrls()
    // The service worker only caches public static files; this is defence in depth.
    void purgePrivateCacheEntries()
  }, [queryClient])

  const endSession = useCallback(() => {
    clearPrivateState()
    setSessionEnded(true)
  }, [clearPrivateState])

  // Any protected API call answering 401 ends the session client-side.
  // RequireAuth then redirects to /login?returnTo=<current path>.
  useEffect(() => onUnauthenticated(endSession), [endSession])

  const sessionQuery = useQuery({
    queryKey: sessionQueryKey,
    queryFn: async ({ signal }) => {
      const hadSession = queryClient.getQueryData(sessionQueryKey) != null
      const session = await getSession(signal)
      // A previously valid session expired (idle/absolute timeout).
      if (!session && hadSession) emitUnauthenticated()
      return session
    },
    enabled: !sessionEnded,
    staleTime: SESSION_STALE_TIME,
    refetchOnWindowFocus: true,
    retry: (failureCount, error) =>
      !(error instanceof ApiError && error.status === 401) && failureCount < 1,
  })

  const session = sessionEnded ? null : (sessionQuery.data ?? null)
  const status: AuthStatus = sessionEnded
    ? 'unauthenticated'
    : sessionQuery.isPending
      ? 'loading'
      : session
        ? 'authenticated'
        : 'unauthenticated'

  // Proactively re-check when the absolute session lifetime ends.
  const expiresAt = session?.expiresAt
  useEffect(() => {
    if (!expiresAt) return
    const expiry = Date.parse(expiresAt)
    if (Number.isNaN(expiry)) return
    const delay = Math.min(Math.max(expiry - Date.now() + EXPIRY_GRACE_MS, 0), MAX_TIMEOUT)
    const timer = window.setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey })
    }, delay)
    return () => window.clearTimeout(timer)
  }, [expiresAt, queryClient])

  const login = useCallback((returnTo?: string) => {
    assignLocation(buildLoginUrl(returnTo ?? currentPath()))
  }, [])

  const logout = useCallback(async () => {
    let response: LogoutResponse
    try {
      response = await postLogout()
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        // Already signed out server-side: still wipe local state.
        clearPrivateState()
        assignLocation('/login')
        return
      }
      throw error
    }
    clearPrivateState()
    // Only follow an absolute https URL (the Cognito logout endpoint).
    assignLocation(isSafeLogoutUrl(response.logoutUrl) ? response.logoutUrl : '/signed-out')
  }, [clearPrivateState])

  const user = session?.user ?? null
  const value = useMemo(() => ({ status, user, login, logout }), [status, user, login, logout])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
