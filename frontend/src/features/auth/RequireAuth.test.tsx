import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { hasCsrfToken } from '@/services/api'
import { authenticatedSession, errorResponse, jsonResponse, storageUsage } from '@/test/api-mock'
import { renderRoute } from '@/test/render'

describe('RequireAuth', () => {
  it('redirects to /login with returnTo when the session probe returns 401', async () => {
    const { router } = renderRoute('/photos?sort=name', { session: 'unauthenticated' })
    // Generous timeout: the app shell starts several queries before the 401 arrives.
    expect(
      await screen.findByRole('link', { name: 'Sign in' }, { timeout: 5000 }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toBe(
      `?returnTo=${encodeURIComponent('/photos?sort=name')}`,
    )
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
  })

  it('renders the app shell when the session is valid', async () => {
    const { router } = renderRoute('/photos')
    expect(await screen.findByRole('banner')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/photos')
    expect(hasCsrfToken()).toBe(true)
  })

  it('renders no shell or private content while the session is loading', () => {
    const { fetchMock } = renderRoute('/drive', { session: 'pending' })
    expect(screen.getByRole('status')).toHaveTextContent('Checking your session…')
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
    expect(screen.queryByRole('main')).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    // Protected data is not requested before the session is confirmed.
    const urls = fetchMock.mock.calls.map(([url]) => String(url))
    expect(urls).toEqual(['/api/v1/auth/session'])
  })

  it('treats a failed session probe as signed out (no shell rendered)', async () => {
    renderRoute('/drive', {
      handlers: { 'GET /auth/session': () => errorResponse(500, 'INTERNAL_ERROR') },
    })
    // The probe retries once on non-401 failures before giving up.
    expect(
      await screen.findByRole('link', { name: 'Sign in' }, { timeout: 6000 }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
  }, 10_000)
})

describe('global 401 handling', () => {
  it('clears private state and redirects to /login when a protected call returns 401', async () => {
    const { router, queryClient } = renderRoute('/drive?folder=1', {
      handlers: {
        'GET /storage': () => errorResponse(401, 'UNAUTHENTICATED'),
        'GET /health': () => jsonResponse({ data: { status: 'ok' } }),
      },
    })
    // Generous timeout: the app shell starts several queries before the 401 arrives.
    expect(
      await screen.findByRole('link', { name: 'Sign in' }, { timeout: 5000 }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toBe(`?returnTo=${encodeURIComponent('/drive?folder=1')}`)
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
    expect(hasCsrfToken()).toBe(false)
    expect(queryClient.getQueryData(['storage'])).toBeUndefined()
  }, 10_000)

  it('re-checks the session when the absolute expiry passes', async () => {
    let calls = 0
    const { router } = renderRoute('/drive', {
      handlers: {
        'GET /auth/session': () => {
          calls += 1
          if (calls > 1) return errorResponse(401, 'UNAUTHENTICATED')
          return jsonResponse({
            data: { ...authenticatedSession, expiresAt: new Date(Date.now() - 900).toISOString() },
          })
        },
        'GET /storage': () => jsonResponse({ data: storageUsage }),
      },
    })
    // The session is already past its absolute expiry, so the app may re-check and redirect
    // before the shell is ever observable; assert the outcome, not a transient intermediate state.
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'), { timeout: 5000 })
    expect(calls).toBe(2)
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
  }, 15_000)
})
