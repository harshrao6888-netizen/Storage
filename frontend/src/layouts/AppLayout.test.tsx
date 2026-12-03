import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { errorResponse } from '@/test/api-mock'
import { renderAppRoute } from '@/test/render'

const expectedLinks: [string, string][] = [
  ['Home', '/'],
  ['My Drive', '/drive'],
  ['Photos', '/photos'],
  ['Videos', '/videos'],
  ['Documents', '/documents'],
  ['Recent', '/recent'],
  ['Starred', '/starred'],
  ['Trash', '/trash'],
  ['Settings', '/settings'],
]

describe('AppLayout', () => {
  it('renders all navigation links with correct hrefs', async () => {
    await renderAppRoute('/')
    const nav = screen.getByRole('navigation', { name: 'Main' })
    for (const [name, href] of expectedLinks) {
      expect(within(nav).getByRole('link', { name })).toHaveAttribute('href', href)
    }
    expect(within(nav).getAllByRole('link')).toHaveLength(expectedLinks.length)
  })

  it('renders landmarks, skip link and the app name', async () => {
    await renderAppRoute('/')
    expect(screen.getByRole('banner')).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content')
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute(
      'href',
      '#main-content',
    )
    expect(screen.getByRole('link', { name: 'Personal Drive' })).toBeInTheDocument()
  })

  it('marks the current route link as active', async () => {
    await renderAppRoute('/photos')
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'Photos' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  it('shows real storage usage from the API', async () => {
    await renderAppRoute('/drive')
    const widget = screen.getByRole('region', { name: 'Storage' })
    expect(await within(widget).findByText('1.5 GB of 1 TB used')).toBeInTheDocument()
    expect(within(widget).getByRole('progressbar', { name: 'Storage usage' })).toHaveAttribute(
      'aria-valuenow',
    )
  })

  it('shows storage usage as unavailable when the API fails', async () => {
    await renderAppRoute('/drive', {
      handlers: { 'GET /storage': () => errorResponse(500, 'INTERNAL_ERROR') },
    })
    const widget = screen.getByRole('region', { name: 'Storage' })
    expect(
      await within(widget).findByRole('progressbar', { name: 'Storage usage unavailable' }),
    ).not.toHaveAttribute('aria-valuenow')
    expect(within(widget).getByText('Storage usage unavailable')).toBeInTheDocument()
  })

  it('renders NotFoundPage for unknown routes', async () => {
    await renderAppRoute('/does-not-exist')
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to Home' })).toHaveAttribute('href', '/')
  })

  it('enables Upload files and New folder', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/')
    await user.click(screen.getByRole('button', { name: 'New' }))
    const upload = await screen.findByRole('menuitem', { name: /Upload files/ })
    expect(upload).not.toHaveAttribute('aria-disabled')
    expect(screen.getByRole('menuitem', { name: /New folder/ })).not.toHaveAttribute(
      'aria-disabled',
    )
  })

  it('links the storage widget to the storage dashboard', async () => {
    await renderAppRoute('/trash')
    const widget = screen.getByRole('region', { name: 'Storage' })
    expect(within(widget).getByRole('link', { name: 'Storage details' })).toHaveAttribute(
      'href',
      '/storage',
    )
  })

  it('shows the signed-in email and an enabled sign out item', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/')
    await user.click(screen.getByRole('button', { name: 'Account menu' }))
    expect(await screen.findByText('owner@example.com')).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).not.toHaveAttribute('aria-disabled')
  })

  it('opens the mobile navigation drawer from the menu button', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/')
    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }))
    const dialog = await screen.findByRole('dialog', { name: 'Navigation' })
    expect(within(dialog).getByRole('link', { name: 'Trash' })).toHaveAttribute('href', '/trash')
  })
})
