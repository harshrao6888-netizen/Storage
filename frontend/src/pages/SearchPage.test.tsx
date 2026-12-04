import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { jsonResponse, type ApiHandlers } from '@/test/api-mock'
import { contentsResponse, makeFile, makeFolder } from '@/test/fixtures'
import { renderAppRoute } from '@/test/render'

vi.mock('@/utils/navigation', () => ({ assignLocation: vi.fn() }))

const folder = makeFolder('f-rep', { name: 'Reports 2026' })
const file = makeFile('file-rep', {
  name: 'report.pdf',
  mimeType: 'application/pdf',
  category: 'document',
})
const later = makeFile('file-rep-2', { name: 'report-final.pdf', category: 'document' })

function searchHandlers(seen: URLSearchParams[]): ApiHandlers {
  return {
    'GET /search': (_init, url) => {
      seen.push(url.searchParams)
      const cursor = url.searchParams.get('cursor')
      if (cursor === 'c2') return jsonResponse({ data: [], meta: { nextCursor: 'c3' } })
      if (cursor === 'c3') return jsonResponse({ data: [{ type: 'file', ...later }], meta: {} })
      return jsonResponse({
        data: [
          { type: 'file', ...file },
          { type: 'folder', ...folder },
        ],
        meta: { nextCursor: 'c2' },
      })
    },
    'GET /folders/f-rep/contents': () =>
      contentsResponse({ folder, breadcrumbs: [{ id: 'f-rep', name: folder.name }] }),
  }
}

describe('search', () => {
  it('submits from the top bar and renders mixed folder and file results', async () => {
    const user = userEvent.setup()
    const seen: URLSearchParams[] = []
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const { router } = await renderAppRoute('/drive', { handlers: searchHandlers(seen) })

    const box = screen.getByRole('searchbox', { name: 'Search in Drive' })
    await user.type(box, '  report {Enter}')
    await waitFor(() => expect(router.state.location.pathname).toBe('/search'))
    expect(router.state.location.search).toBe('?q=report')

    expect(await screen.findByRole('list', { name: 'Folders' })).toHaveTextContent('Reports 2026')
    expect(screen.getByRole('list', { name: 'Files' })).toHaveTextContent('report.pdf')
    expect(seen[0].get('q')).toBe('report')
    expect(seen[0].has('category')).toBe(false)
    for (const [key, value] of setItem.mock.calls) {
      expect(`${key}${value}`).not.toContain('report')
    }
  })

  it('keeps paging on Load more with the cursor, even through empty pages', async () => {
    const user = userEvent.setup()
    const seen: URLSearchParams[] = []
    await renderAppRoute('/search?q=report', { handlers: searchHandlers(seen) })
    await screen.findByText('report.pdf')

    await user.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(seen.at(-1)?.get('cursor')).toBe('c2'))
    await user.click(await screen.findByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('report-final.pdf')).toBeInTheDocument()
    expect(seen.at(-1)?.get('cursor')).toBe('c3')
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('filters by category and opens folder and file results', async () => {
    const user = userEvent.setup()
    const seen: URLSearchParams[] = []
    const { router } = await renderAppRoute('/search?q=report', {
      handlers: searchHandlers(seen),
    })
    await screen.findByText('report.pdf')

    await user.click(screen.getByRole('button', { name: /^report\.pdf/ }))
    expect(await screen.findByRole('dialog', { name: 'report.pdf' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    const filters = screen.getByRole('group', { name: 'Filter by type' })
    await user.click(within(filters).getByRole('button', { name: 'Documents' }))
    await waitFor(() => expect(seen.at(-1)?.get('category')).toBe('document'))
    await user.click(within(filters).getByRole('button', { name: 'All' }))
    await waitFor(() => expect(seen.at(-1)?.has('category')).toBe(false))

    await user.click(await screen.findByRole('button', { name: /^Reports 2026/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/drive/folders/f-rep'))
  })

  it('renders the search term as text', async () => {
    const term = '<img src=x onerror=alert(1)>'
    await renderAppRoute(`/search?${new URLSearchParams({ q: term })}`, {
      handlers: { 'GET /search': () => jsonResponse({ data: [], meta: {} }) },
    })
    expect(await screen.findByText(`Results for “${term}”`)).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'No results' })).toBeInTheDocument()
    expect(document.querySelector('img[src="x"]')).toBeNull()
    expect(screen.getByRole('searchbox', { name: 'Search in Drive' })).toHaveValue(term)
  })
})
