import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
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
