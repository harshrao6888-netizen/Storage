import { API_BASE, apiFetch, ApiError, setCsrfToken } from '@/services/api'
import type { LogoutResponse, SessionResponse, SessionUser } from '@/types/api'
import { sanitizeReturnTo } from '@/utils/returnTo'

/** Session data kept in the query cache — deliberately without the CSRF token. */
export interface Session {
  user: SessionUser
  expiresAt: string
  idleTimeoutSeconds: number
}

/**
 * Probe the current session. Resolves `null` when the server says the user is
 * not signed in (401); other failures reject. Stores the CSRF token in memory.
 */
export async function getSession(signal?: AbortSignal): Promise<Session | null> {
  try {
    const data = await apiFetch<SessionResponse>(
      '/auth/session',
      { method: 'GET', signal },
      { notifyUnauthenticated: false },
    )
    setCsrfToken(data.csrfToken)
    return {
      user: { email: typeof data.user?.email === 'string' ? data.user.email : null },
      expiresAt: data.expiresAt,
      idleTimeoutSeconds: data.idleTimeoutSeconds,
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

export function postLogout(): Promise<LogoutResponse> {
  return apiFetch<LogoutResponse>(
    '/auth/logout',
    { method: 'POST', body: '{}' },
    { notifyUnauthenticated: false },
  )
}

/** URL of the server-side login endpoint (a full-page navigation, never fetch). */
export function buildLoginUrl(returnTo?: string | null): string {
  return `${API_BASE}/auth/login?returnTo=${encodeURIComponent(sanitizeReturnTo(returnTo))}`
}

/** True only for absolute `https:` URLs (the Cognito logout endpoint). */
export function isSafeLogoutUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}
