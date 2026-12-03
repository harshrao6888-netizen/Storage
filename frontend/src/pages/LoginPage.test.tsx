import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderRoute } from '@/test/render'

async function signInHref(path: string) {
  renderRoute(path, { session: 'unauthenticated' })
  return (await screen.findByRole('link', { name: 'Sign in' })).getAttribute('href')
}

describe('LoginPage', () => {
  it('renders without the app shell', async () => {
    renderRoute('/login', { session: 'unauthenticated' })
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByText('Personal Drive')).toBeInTheDocument()
    expect(screen.getByText('Sign in to access your private drive.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Password reset and multi-factor authentication are handled on the secure sign-in page.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.queryByText(/sign up|register|create account/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('builds the login href from a valid returnTo', async () => {
    expect(await signInHref(`/login?returnTo=${encodeURIComponent('/photos?sort=name')}`)).toBe(
      `/api/v1/auth/login?returnTo=${encodeURIComponent('/photos?sort=name')}`,
    )
  })

  it('defaults returnTo to "/"', async () => {
    expect(await signInHref('/login')).toBe('/api/v1/auth/login?returnTo=%2F')
  })

  it.each(['//evil.com', 'https://evil.com', '/\\evil.com', 'javascript:alert(1)'])(
    'rejects malicious returnTo %s',
    async (value) => {
      expect(await signInHref(`/login?returnTo=${encodeURIComponent(value)}`)).toBe(
        '/api/v1/auth/login?returnTo=%2F',
      )
    },
  )

  it.each([
    ['login_failed', 'Sign-in failed. Please try again.'],
    ['access_denied', 'This account is not authorized to use this drive.'],
  ])('maps error=%s to a fixed message', async (code, message) => {
    renderRoute(`/login?error=${code}`, { session: 'unauthenticated' })
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  })

  it('never renders the raw error value', async () => {
    const payload = '<img src=x onerror=alert(1)>'
    const { container } = renderRoute(`/login?error=${encodeURIComponent(payload)}`, {
      session: 'unauthenticated',
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in failed. Please try again.')
    expect(container.innerHTML).not.toContain('onerror')
    expect(container.textContent).not.toContain(payload)
    expect(container.querySelector('img')).toBeNull()
  })

  it('redirects an authenticated user to the validated returnTo', async () => {
    const { router } = renderRoute(`/login?returnTo=${encodeURIComponent('/photos')}`)
    expect(await screen.findByRole('banner')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/photos')
  })

  it('redirects an authenticated user to "/" for a malicious returnTo', async () => {
    const { router } = renderRoute(`/login?returnTo=${encodeURIComponent('//evil.com')}`)
    expect(await screen.findByRole('banner')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/')
  })
})

describe('SignedOutPage', () => {
  it('confirms sign out and offers to sign in again', async () => {
    renderRoute('/signed-out', { session: 'unauthenticated' })
    expect(
      await screen.findByRole('heading', { level: 1, name: 'You have been signed out.' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in again' })).toHaveAttribute(
      'href',
      '/api/v1/auth/login?returnTo=%2F',
    )
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
  })
})
