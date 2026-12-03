import { createContext } from 'react'
import type { SessionUser } from '@/types/api'

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated'

export interface AuthContextValue {
  status: AuthStatus
  user: SessionUser | null
  /** Full-page navigation to the server-side login flow. */
  login: (returnTo?: string) => void
  /** Ends the session server-side, wipes private client state and leaves the app. */
  logout: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export const sessionQueryKey = ['auth', 'session'] as const
