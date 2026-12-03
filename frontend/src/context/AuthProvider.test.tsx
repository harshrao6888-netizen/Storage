import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { storageQueryKey } from '@/hooks/useStorageUsage'
import { hasCsrfToken } from '@/services/api'
import { errorResponse, jsonResponse, TEST_CSRF_TOKEN, type ApiHandlers } from '@/test/api-mock'
import { renderAppRoute } from '@/test/render'
import { assignLocation } from '@/utils/navigation'
import { trackedObjectUrlCount, trackObjectUrl } from '@/utils/objectUrls'

vi.mock('@/utils/navigation', () => ({ assignLocation: vi.fn() }))

const COGNITO_LOGOUT = 'https://auth.example.com/logout?client_id=abc&logout_uri=x'

async function signOut(handlers: ApiHandlers) {
  const user = userEvent.setup()
  const result = await renderAppRoute('/drive', { handlers })
  await screen.findByText('1.5 GB of 1 TB used')
  expect(result.queryClient.getQueryData(storageQueryKey)).toBeDefined()
  await user.click(screen.getByRole('button', { name: 'Account menu' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }))
  return result
}

beforeEach(() => {
  vi.mocked(assignLocation).mockClear()
  // jsdom does not implement revokeObjectURL.
  URL.revokeObjectURL ??= () => {}
})

describe('logout', () => {
  it('posts with the CSRF token, clears private state and follows the https logout URL', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    trackObjectUrl('blob:http://localhost/private-1')
    const { queryClient, fetchMock } = await signOut({
      'POST /auth/logout': () => jsonResponse({ data: { logoutUrl: COGNITO_LOGOUT } }),
    })

    await waitFor(() => expect(assignLocation).toHaveBeenCalledWith(COGNITO_LOGOUT))
    const logoutCall = fetchMock.mock.calls.find(([url]) => String(url) === '/api/v1/auth/logout')
    const init = logoutCall?.[1]
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe('{}')
    expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe(TEST_CSRF_TOKEN)
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json')

    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    expect(queryClient.getQueryData(storageQueryKey)).toBeUndefined()
    expect(hasCsrfToken()).toBe(false)
    expect(revoke).toHaveBeenCalledWith('blob:http://localhost/private-1')
    expect(trackedObjectUrlCount()).toBe(0)
  })

  it.each(['http://auth.example.com/logout', 'javascript:alert(1)', '/elsewhere', ''])(
    'refuses a non-https logout URL (%s) and goes to /signed-out',
    async (logoutUrl) => {
      const { queryClient } = await signOut({
        'POST /auth/logout': () => jsonResponse({ data: { logoutUrl } }),
      })
      await waitFor(() => expect(assignLocation).toHaveBeenCalledTimes(1))
      expect(assignLocation).toHaveBeenCalledWith('/signed-out')
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    },
  )

  it('still clears state and goes to /login when logout returns 401', async () => {
    const { queryClient } = await signOut({
      'POST /auth/logout': () => errorResponse(401, 'UNAUTHENTICATED'),
    })
    await waitFor(() => expect(assignLocation).toHaveBeenCalledWith('/login'))
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    expect(hasCsrfToken()).toBe(false)
  })

  it('shows an error toast and keeps the session when logout fails', async () => {
    const { queryClient } = await signOut({
      'POST /auth/logout': () => errorResponse(403, 'FORBIDDEN'),
    })
    expect(await screen.findByText('Sign out failed. Please try again.')).toBeInTheDocument()
    expect(assignLocation).not.toHaveBeenCalled()
    expect(hasCsrfToken()).toBe(true)
    expect(queryClient.getQueryData(storageQueryKey)).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).not.toHaveAttribute('aria-disabled')
  })
})

describe('CSRF token storage', () => {
  it('is never written to localStorage or sessionStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    await signOut({
      'POST /auth/logout': () => jsonResponse({ data: { logoutUrl: COGNITO_LOGOUT } }),
    })
    await waitFor(() => expect(assignLocation).toHaveBeenCalled())
    for (const [key, value] of setItem.mock.calls) {
      expect(key).not.toContain(TEST_CSRF_TOKEN)
      expect(value).not.toContain(TEST_CSRF_TOKEN)
    }
    expect(JSON.stringify({ ...window.localStorage })).not.toContain(TEST_CSRF_TOKEN)
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(TEST_CSRF_TOKEN)
  })
})
