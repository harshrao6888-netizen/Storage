import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, type ApiHandlers } from '@/test/api-mock'
import { renderAppRoute } from '@/test/render'
import type { FileDto } from '@/types/api'
import { assignLocation } from '@/utils/navigation'

vi.mock('@/utils/navigation', () => ({ assignLocation: vi.fn() }))

const XSS_NAME = '<img src=x onerror=alert(1)>.jpg'

function makeFile(id: string, overrides: Partial<FileDto> = {}): FileDto {
  return {
    id,
    name: `${id}.jpg`,
    mimeType: 'image/jpeg',
    category: 'photo',
    sizeBytes: 2048,
    createdAt: '2026-03-04T10:00:00.000Z',
    updatedAt: '2026-03-04T10:00:00.000Z',
    isStarred: false,
    folderId: 'ROOT',
    previewable: true,
    ...overrides,
  }
}

const page1 = [
  makeFile('photo-1', { name: 'beach.jpg' }),
  makeFile('video-1', { name: 'clip.mov', mimeType: 'video/quicktime', category: 'video' }),
  makeFile('doc-1', { name: 'report.pdf', mimeType: 'application/pdf', category: 'document' }),
  makeFile('zip-1', {
    name: 'archive.zip',
    mimeType: 'application/zip',
    category: 'other',
    previewable: false,
  }),
]
const page2 = [makeFile('photo-2', { name: 'sunset.jpg' })]

function filesHandler(seen: URLSearchParams[]): ApiHandlers {
  return {
    'GET /files': (_init, url) => {
      seen.push(url.searchParams)
      if (url.searchParams.get('cursor') === 'cursor-2') {
        return jsonResponse({ data: page2, meta: {} })
      }
      return jsonResponse({ data: page1, meta: { nextCursor: 'cursor-2' } })
    },
  }
}

beforeEach(() => {
  vi.mocked(assignLocation).mockClear()
})

describe('DrivePage listing', () => {
  it('renders files in grid and list views', async () => {
    const user = userEvent.setup()
    const seen: URLSearchParams[] = []
    await renderAppRoute('/drive', { handlers: filesHandler(seen) })

    const grid = await screen.findByRole('list', { name: 'Files' })
    expect(within(grid).getByText('beach.jpg')).toBeInTheDocument()
    expect(within(grid).getAllByRole('button')).toHaveLength(4)
    expect(seen[0].get('sort')).toBe('date')
    expect(seen[0].get('order')).toBe('desc')
    expect(seen[0].has('category')).toBe(false)
    // No image previews are loaded in the grid.
    expect(grid.querySelector('img')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Switch to list view' }))
    const table = await screen.findByRole('table', { name: 'Files' })
    const row = within(table).getByRole('row', { name: /report\.pdf/ })
    expect(within(row).getByText('PDF document')).toBeInTheDocument()
    expect(within(row).getByText('2 KB')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'report.pdf' })).toBeInTheDocument()
  })

  it('loads the next page with the cursor', async () => {
    const user = userEvent.setup()
    const seen: URLSearchParams[] = []
    await renderAppRoute('/drive', { handlers: filesHandler(seen) })
    await screen.findByText('beach.jpg')

    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('sunset.jpg')).toBeInTheDocument()
    expect(seen.at(-1)?.get('cursor')).toBe('cursor-2')
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('refetches with the selected sort, order and category', async () => {
    const user = userEvent.setup()
    const seen: URLSearchParams[] = []
    await renderAppRoute('/drive', { handlers: filesHandler(seen) })
    await screen.findByText('beach.jpg')

    await user.selectOptions(screen.getByLabelText('Sort by'), 'name')
    await waitFor(() => expect(seen.at(-1)?.get('sort')).toBe('name'))

    await user.click(screen.getByRole('button', { name: 'Sort ascending' }))
    await waitFor(() => expect(seen.at(-1)?.get('order')).toBe('asc'))
    expect(seen.at(-1)?.get('sort')).toBe('name')

    const filters = screen.getByRole('group', { name: 'Filter by type' })
    await user.click(within(filters).getByRole('button', { name: 'Videos' }))
    await waitFor(() => expect(seen.at(-1)?.get('category')).toBe('video'))
    expect(seen.at(-1)?.get('sort')).toBe('date')
    expect(within(filters).getByRole('button', { name: 'Videos' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByLabelText('Sort by')).toBeDisabled()
  })

  it('shows the empty state when there are no files', async () => {
    await renderAppRoute('/drive')
    expect(await screen.findByRole('heading', { name: 'No files yet' })).toBeInTheDocument()
  })

  it('shows an error state with retry', async () => {
    const user = userEvent.setup()
    let fail = true
    await renderAppRoute('/drive', {
      handlers: {
        'GET /files': () =>
          fail
            ? jsonResponse({ error: { code: 'INTERNAL_ERROR', message: 'boom' } }, 500)
            : jsonResponse({ data: page1, meta: {} }),
      },
    })
    expect(await screen.findByRole('heading', { name: "Couldn't load files" })).toBeInTheDocument()
    fail = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('beach.jpg')).toBeInTheDocument()
  })

  it('filters category pages by category with date order', async () => {
    const seen: URLSearchParams[] = []
    await renderAppRoute('/photos', { handlers: filesHandler(seen) })
    await screen.findByText('beach.jpg')
    expect(seen[0].get('category')).toBe('photo')
    expect(seen[0].get('sort')).toBe('date')
    expect(seen[0].get('order')).toBe('desc')
  })
})

describe('preview dialog', () => {
  async function openPreview(name: string) {
    const user = userEvent.setup()
    const seen: URLSearchParams[] = []
    await renderAppRoute('/drive', { handlers: filesHandler(seen) })
    await user.click(await screen.findByRole('button', { name: new RegExp(name) }))
    const dialog = await screen.findByRole('dialog', { name })
    return { user, dialog }
  }

  it('previews images through the API redirect endpoint and downloads via navigation', async () => {
    const { user, dialog } = await openPreview('beach.jpg')
    const img = within(dialog).getByRole('img', { name: 'beach.jpg' })
    expect(img).toHaveAttribute('src', '/api/v1/files/photo-1/preview')
    expect(within(dialog).getByText('JPG photo')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Download' }))
    expect(assignLocation).toHaveBeenCalledWith('/api/v1/files/photo-1/download')
  })

  it('shows a codec message when the video cannot play', async () => {
    const { dialog } = await openPreview('clip.mov')
    const video = dialog.querySelector('video')
    expect(video).toHaveAttribute('src', '/api/v1/files/video-1/preview')
    expect(video).toHaveAttribute('preload', 'metadata')
    fireEvent.error(video as HTMLVideoElement)
    expect(
      await within(dialog).findByText(
        "This video format can't be played in your browser. Download it instead.",
      ),
    ).toBeInTheDocument()
  })

  it('opens PDFs in a new tab and handles non-previewable files', async () => {
    const { user, dialog } = await openPreview('report.pdf')
    const link = within(dialog).getByRole('link', { name: 'Open PDF' })
    expect(link).toHaveAttribute('href', '/api/v1/files/doc-1/preview')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')

    await user.click(within(dialog).getByRole('button', { name: 'Next file' }))
    const next = await screen.findByRole('dialog', { name: 'archive.zip' })
    expect(within(next).getByText('Preview not available for this file.')).toBeInTheDocument()
    expect(within(next).getByRole('button', { name: 'Download' })).toBeInTheDocument()
  })

  it('navigates with arrow keys and closes with Escape', async () => {
    const { user } = await openPreview('beach.jpg')
    expect(screen.getByRole('button', { name: 'Previous file' })).toBeDisabled()
    await user.keyboard('{ArrowRight}')
    expect(await screen.findByRole('dialog', { name: 'clip.mov' })).toBeInTheDocument()
    await user.keyboard('{ArrowLeft}')
    expect(await screen.findByRole('dialog', { name: 'beach.jpg' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})

describe('untrusted file names', () => {
  it('renders a malicious name as text only', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/drive', {
      handlers: {
        'GET /files': () =>
          jsonResponse({ data: [makeFile('evil', { name: XSS_NAME })], meta: {} }),
      },
    })
    const grid = await screen.findByRole('list', { name: 'Files' })
    expect(within(grid).getByText(XSS_NAME)).toBeInTheDocument()
    expect(document.querySelector('img[src="x"]')).toBeNull()

    await user.click(within(grid).getByRole('button'))
    const dialog = await screen.findByRole('dialog', { name: XSS_NAME })
    expect(within(dialog).getByRole('img', { name: XSS_NAME })).toHaveAttribute(
      'src',
      '/api/v1/files/evil/preview',
    )
    expect(document.querySelector('img[src="x"]')).toBeNull()
  })
})
