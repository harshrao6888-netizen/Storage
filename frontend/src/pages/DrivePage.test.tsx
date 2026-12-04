import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { errorResponse, jsonResponse, type ApiHandlers } from '@/test/api-mock'
import { contentsResponse, escapeRegExp, makeFile, makeFolder } from '@/test/fixtures'
import { renderAppRoute } from '@/test/render'
import { uploadManager } from '@/features/uploads/upload-manager'
import { assignLocation } from '@/utils/navigation'

vi.mock('@/utils/navigation', () => ({ assignLocation: vi.fn() }))

const XSS_NAME = '<img src=x onerror=alert(1)>.jpg'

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
const folderA = makeFolder('fa', { name: 'Alpha' })
const folderB = makeFolder('fb', { name: 'Beta', parentId: 'fa' })

function rootHandler(seen: URLSearchParams[], folders = [folderA]): ApiHandlers {
  return {
    'GET /folders/ROOT/contents': (_init, url) => {
      seen.push(url.searchParams)
      if (url.searchParams.get('cursor') === 'cursor-2') return contentsResponse({ files: page2 })
      return contentsResponse({ folders, files: page1, nextCursor: 'cursor-2' })
    },
  }
}

function openButton(name: string) {
  return screen.findByRole('button', { name: new RegExp(`^${escapeRegExp(name)}`) })
}

beforeEach(() => {
  vi.mocked(assignLocation).mockClear()
})

describe('DrivePage listing', () => {
  it('renders folders first, then files, in grid and list views', async () => {
    const user = userEvent.setup()
    const seen: URLSearchParams[] = []
    await renderAppRoute('/drive', { handlers: rootHandler(seen) })

    const files = await screen.findByRole('list', { name: 'Files' })
    const folders = screen.getByRole('list', { name: 'Folders' })
    expect(within(folders).getByText('Alpha')).toBeInTheDocument()
    expect(within(files).getByText('beach.jpg')).toBeInTheDocument()
    // Folders section precedes the files section.
    expect(folders.compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(files).getAllByRole('button', { name: /^Actions for/ })).toHaveLength(4)
    expect(seen[0].get('sort')).toBe('date')
    expect(seen[0].get('order')).toBe('desc')
    // No image previews are loaded in the grid.
    expect(files.querySelector('img')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Switch to list view' }))
    const table = await screen.findByRole('table', { name: 'Files' })
    const row = within(table).getByRole('row', { name: /report\.pdf/ })
    expect(within(row).getByText('PDF document')).toBeInTheDocument()
    expect(within(row).getByText('2 KB')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'report.pdf' })).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Folders' })).toBeInTheDocument()
  })

  it('loads the next page with the cursor', async () => {
    const user = userEvent.setup()
    const seen: URLSearchParams[] = []
    await renderAppRoute('/drive', { handlers: rootHandler(seen) })
    await screen.findByText('beach.jpg')

    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('sunset.jpg')).toBeInTheDocument()
    expect(seen.at(-1)?.get('cursor')).toBe('cursor-2')
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
    // Folders from the first page are kept.
    expect(screen.getByText('Alpha')).toBeInTheDocument()
  })

  it('refetches with the selected sort and order', async () => {
    const user = userEvent.setup()
    const seen: URLSearchParams[] = []
    await renderAppRoute('/drive', { handlers: rootHandler(seen) })
    await screen.findByText('beach.jpg')

    await user.selectOptions(screen.getByLabelText('Sort by'), 'name')
    await waitFor(() => expect(seen.at(-1)?.get('sort')).toBe('name'))

    await user.click(screen.getByRole('button', { name: 'Sort ascending' }))
    await waitFor(() => expect(seen.at(-1)?.get('order')).toBe('asc'))
    expect(seen.at(-1)?.get('sort')).toBe('name')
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
        'GET /folders/ROOT/contents': () =>
          fail ? errorResponse(500, 'INTERNAL_ERROR') : contentsResponse({ files: page1 }),
      },
    })
    expect(
      await screen.findByRole('heading', { name: "Couldn't load this folder" }),
    ).toBeInTheDocument()
    fail = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('beach.jpg')).toBeInTheDocument()
  })

  it('filters category pages by category with date order', async () => {
    const seen: URLSearchParams[] = []
    await renderAppRoute('/photos', {
      handlers: {
        'GET /files': (_init, url) => {
          seen.push(url.searchParams)
          return jsonResponse({ data: page1, meta: {} })
        },
      },
    })
    await screen.findByRole('button', { name: /^beach\.jpg, uploaded/ })
    expect(seen[0].get('category')).toBe('photo')
    expect(seen[0].get('sort')).toBe('date')
    expect(seen[0].get('order')).toBe('desc')
  })
})

describe('folder navigation', () => {
  const handlers: ApiHandlers = {
    'GET /folders/ROOT/contents': () => contentsResponse({ folders: [folderA] }),
    'GET /folders/fa/contents': () =>
      contentsResponse({
        folder: folderA,
        breadcrumbs: [{ id: 'fa', name: 'Alpha' }],
        folders: [folderB],
        files: [makeFile('in-a', { name: 'inside-alpha.pdf', folderId: 'fa' })],
      }),
    'GET /folders/fb/contents': () =>
      contentsResponse({
        folder: folderB,
        breadcrumbs: [
          { id: 'fa', name: 'Alpha' },
          { id: 'fb', name: 'Beta' },
        ],
      }),
  }

  it('opens folders by click and Enter, and navigates back with breadcrumbs', async () => {
    const user = userEvent.setup()
    const { router } = await renderAppRoute('/drive', { handlers })

    await user.click(await openButton('Alpha'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Alpha' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/drive/folders/fa')
    expect(screen.getByText('inside-alpha.pdf')).toBeInTheDocument()

    const beta = await openButton('Beta')
    beta.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('heading', { level: 1, name: 'Beta' })).toBeInTheDocument()

    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(within(crumbs).getByText('Beta')).toHaveAttribute('aria-current', 'page')
    expect(within(crumbs).getByRole('link', { name: 'Alpha' })).toHaveAttribute(
      'href',
      '/drive/folders/fa',
    )
    await user.click(within(crumbs).getByRole('link', { name: 'My Drive' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'My Drive' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/drive')
  })

  it('has a visible Upload button in an open folder that uploads into that folder', async () => {
    const addFiles = vi.spyOn(uploadManager, 'addFiles').mockImplementation(() => undefined)
    await renderAppRoute('/drive/folders/fa', {
      handlers: {
        'GET /folders/fa/contents': () =>
          contentsResponse({ folder: folderA, breadcrumbs: [{ id: 'fa', name: 'Alpha' }] }),
      },
    })
    const button = await screen.findByRole('button', { name: 'Upload files to Alpha' })
    expect(button).toBeVisible()
    const file = new File(['hello'], 'a.jpg', { type: 'image/jpeg' })
    fireEvent.change(screen.getByTestId('folder-upload-input'), { target: { files: [file] } })
    expect(addFiles).toHaveBeenCalledWith([file], 'fa')
  })

  it('shows a not-found state for a missing folder', async () => {
    await renderAppRoute('/drive/folders/gone', {
      handlers: { 'GET /folders/gone/contents': () => errorResponse(404, 'NOT_FOUND') },
    })
    expect(
      await screen.findByRole('heading', { name: "This folder doesn't exist" }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to My Drive' })).toHaveAttribute('href', '/drive')
  })
})

describe('preview dialog', () => {
  async function openPreview(name: string) {
    const user = userEvent.setup()
    await renderAppRoute('/drive', { handlers: rootHandler([]) })
    await user.click(await openButton(name))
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

describe('untrusted names', () => {
  it('renders malicious file, folder and breadcrumb names as text only', async () => {
    const user = userEvent.setup()
    const evilFolder = makeFolder('evil-folder', { name: '<script>alert(1)</script>' })
    await renderAppRoute('/drive', {
      handlers: {
        'GET /folders/ROOT/contents': () =>
          contentsResponse({
            folders: [evilFolder],
            files: [makeFile('evil', { name: XSS_NAME })],
          }),
        'GET /folders/evil-folder/contents': () =>
          contentsResponse({
            folder: evilFolder,
            breadcrumbs: [{ id: 'evil-folder', name: evilFolder.name }],
          }),
      },
    })
    const grid = await screen.findByRole('list', { name: 'Files' })
    expect(within(grid).getByText(XSS_NAME)).toBeInTheDocument()
    expect(document.querySelector('img[src="x"]')).toBeNull()
    expect(document.querySelector('main script')).toBeNull()

    await user.click(await openButton(XSS_NAME))
    const dialog = await screen.findByRole('dialog', { name: XSS_NAME })
    expect(within(dialog).getByRole('img', { name: XSS_NAME })).toHaveAttribute(
      'src',
      '/api/v1/files/evil/preview',
    )
    expect(document.querySelector('img[src="x"]')).toBeNull()
    await user.keyboard('{Escape}')

    await user.click(await openButton(evilFolder.name))
    expect(
      await screen.findByRole('heading', { level: 1, name: evilFolder.name }),
    ).toBeInTheDocument()
    expect(document.querySelector('main script')).toBeNull()
  })
})
