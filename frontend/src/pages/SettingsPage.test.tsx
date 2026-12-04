import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initInstallPrompt, resetInstallPromptForTests } from '@/features/pwa/install'
import { renderAppRoute } from '@/test/render'

describe('SettingsPage backend status', () => {
  it('shows online when the health check succeeds', async () => {
    await renderAppRoute('/settings')
    expect(await screen.findByText('Online')).toBeInTheDocument()
  })

  it('shows offline when the health check fails', async () => {
    await renderAppRoute('/settings', {
      handlers: { 'GET /health': () => Promise.reject(new TypeError('Failed to fetch')) },
    })
    expect(await screen.findByText('Offline')).toBeInTheDocument()
  })
})

describe('SettingsPage install app', () => {
  beforeEach(() => {
    resetInstallPromptForTests()
    initInstallPrompt()
  })

  it('shows Add to Home screen instructions when no install prompt is available', async () => {
    await renderAppRoute('/settings')
    const section = await screen.findByRole('region', { name: 'Install app' })
    expect(within(section).getByText(/Add to Home screen/)).toBeInTheDocument()
    expect(within(section).queryByRole('button', { name: 'Install app' })).toBeNull()
    expect(section).not.toHaveTextContent(/backup|back up|background/i)
  })

  it('uses the browser install prompt when offered', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/settings')
    const prompt = vi.fn(async () => undefined)
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    })
    act(() => {
      window.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)
    await user.click(await screen.findByRole('button', { name: 'Install app' }))
    expect(prompt).toHaveBeenCalledTimes(1)
  })
})
