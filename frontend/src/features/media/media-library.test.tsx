import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { durationLabel, formatDuration, groupByUploadMonth } from '@/features/media/media-format'
import { jsonResponse } from '@/test/api-mock'
import { makeFile, requestBodies } from '@/test/fixtures'
import { renderAppRoute } from '@/test/render'
import { assignLocation } from '@/utils/navigation'

vi.mock('@/utils/navigation', () => ({ assignLocation: vi.fn() }))

const dec1 = makeFile('p-dec-1', {
  name: 'dec-one.jpg',
  createdAt: '2026-12-15T12:00:00.000Z',
  hasThumbnail: true,
  width: 4000,
  height: 3000,
})
const dec2 = makeFile('p-dec-2', { name: 'dec-two.png', createdAt: '2026-12-10T12:00:00.000Z' })
const nov1 = makeFile('p-nov-1', {
  name: 'nov-one.heic',
  mimeType: 'image/heic',
  previewable: false,
  createdAt: '2026-11-14T12:00:00.000Z',
})

let observers: { callback: IntersectionObserverCallback; node?: Element }[] = []

beforeEach(() => {
  vi.mocked(assignLocation).mockClear()
  observers = []
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        observers.push({ callback })
      }
      observe(node: Element) {
        const entry = observers.at(-1)
        if (entry) entry.node = node
      }
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return []
      }
    },
  )
})

describe('media formatting', () => {
  it('formats durations as m:ss or h:mm:ss', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(7)).toBe('0:07')
    expect(formatDuration(65)).toBe('1:05')
    expect(formatDuration(3723)).toBe('1:02:03')
    expect(formatDuration(59.6)).toBe('1:00')
    expect(formatDuration(undefined)).toBe('')
    expect(durationLabel(3723)).toBe('1 hour 2 minutes 3 seconds')
  })

  it('groups by upload month, newest first', () => {
    const groups = groupByUploadMonth([dec1, dec2, nov1])
    expect(groups.map((g) => g.label)).toEqual(['December 2026', 'November 2026'])
    expect(groups[0].files.map((f) => f.id)).toEqual(['p-dec-1', 'p-dec-2'])
  })
})

function photosHandlers(files = [dec1, dec2, nov1]) {
  return {
    'GET /files': () => jsonResponse({ data: files, meta: {} }),
  }
}

describe('Photos gallery', () => {
  it('renders month sections with lazy thumbnails and placeholders', async () => {
    await renderAppRoute('/photos', { handlers: photosHandlers() })
    const december = await screen.findByRole('region', { name: 'December 2026' })
    const november = screen.getByRole('region', { name: 'November 2026' })
    expect(within(december).getAllByRole('listitem')).toHaveLength(2)
    expect(within(november).getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByText('Grouped by upload date.')).toBeInTheDocument()

    const tile = within(december).getByRole('button', { name: /^dec-one\.jpg, uploaded/ })
    const img = tile.querySelector('img') as HTMLImageElement
    expect(img).toHaveAttribute('src', '/api/v1/files/p-dec-1/thumbnail')
    expect(img).toHaveAttribute('loading', 'lazy')
    expect(img).toHaveAttribute('decoding', 'async')
    expect(img).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(img).toHaveAttribute('alt', '')

    // No thumbnail → placeholder; a failing thumbnail falls back too.
    const noThumb = within(december).getByRole('button', { name: /^dec-two\.png/ })
    expect(within(noThumb).getByTestId('thumbnail-placeholder')).toBeInTheDocument()
    fireEvent.error(img)
    expect(within(tile).getByTestId('thumbnail-placeholder')).toBeInTheDocument()
    expect(tile.querySelector('img')).toBeNull()
  })

  it('loads the next page when the sentinel scrolls into view, with a Load more fallback', async () => {
    const cursors: (string | null)[] = []
    await renderAppRoute('/photos', {
      handlers: {
        'GET /files': (_init, url) => {
          const cursor = url.searchParams.get('cursor')
          cursors.push(cursor)
          return cursor
            ? jsonResponse({ data: [nov1], meta: {} })
            : jsonResponse({ data: [dec1, dec2], meta: { nextCursor: 'c2' } })
        },
      },
    })
    await screen.findByRole('region', { name: 'December 2026' })
    expect(screen.getByRole('button', { name: 'Load more' })).toBeInTheDocument()

    const observer = observers.find((o) => o.node)
    expect(observer).toBeDefined()
    act(() => {
      observer?.callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      )
    })
    await screen.findByRole('region', { name: 'November 2026' })
    expect(cursors).toEqual([null, 'c2'])
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('opens the full-screen viewer with navigation, zoom, star, details and download', async () => {
    const user = userEvent.setup()
    const { fetchMock } = await renderAppRoute('/photos', {
      handlers: {
        ...photosHandlers(),
        'PATCH /files/p-dec-1': () => jsonResponse({ data: { ...dec1, isStarred: true } }),
      },
    })
    await user.click(await screen.findByRole('button', { name: /^dec-one\.jpg, uploaded/ }))

    const dialog = await screen.findByRole('dialog', { name: 'dec-one.jpg' })
    const photo = within(dialog).getByRole('img', { name: 'dec-one.jpg' })
    expect(photo).toHaveAttribute('src', '/api/v1/files/p-dec-1/preview')
    expect(photo).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(within(dialog).queryByRole('button', { name: 'Previous photo' })).toBeNull()

    // Zoom: buttons, keyboard and double-click.
    await user.click(within(dialog).getByRole('button', { name: 'Zoom in' }))
    expect(photo).toHaveAttribute('data-zoom', '1.5')
    await user.click(within(dialog).getByRole('button', { name: 'Zoom out' }))
    expect(photo).toHaveAttribute('data-zoom', '1')
    fireEvent.keyDown(dialog, { key: '+' })
    expect(photo).toHaveAttribute('data-zoom', '1.5')
    await user.click(within(dialog).getByRole('button', { name: 'Reset zoom' }))
    expect(photo).toHaveAttribute('data-zoom', '1')
    fireEvent.doubleClick(screen.getByTestId('photo-stage'))
    expect(photo).toHaveAttribute('data-zoom', '2')
    fireEvent.doubleClick(screen.getByTestId('photo-stage'))
    expect(photo).toHaveAttribute('data-zoom', '1')

    // Details.
    await user.click(within(dialog).getByRole('button', { name: 'Details' }))
    const details = within(dialog).getByRole('region', { name: 'Details' })
    expect(within(details).getByText('4000 × 3000')).toBeInTheDocument()
    expect(within(details).getByText('2 KB')).toBeInTheDocument()

    // Star (PATCH isStarred) and download (same-origin redirect endpoint).
    await user.click(within(dialog).getByRole('button', { name: 'Star' }))
    await waitFor(() =>
      expect(requestBodies(fetchMock, 'PATCH', '/files/p-dec-1')).toEqual([{ isStarred: true }]),
    )
    await user.click(within(dialog).getByRole('button', { name: 'Download' }))
    expect(assignLocation).toHaveBeenCalledWith('/api/v1/files/p-dec-1/download')

    // Next via button, previous via keyboard; zoom resets per photo.
    fireEvent.keyDown(dialog, { key: '+' })
    await user.click(within(dialog).getByRole('button', { name: 'Next photo' }))
    expect(await screen.findByRole('dialog', { name: 'dec-two.png' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'dec-two.png' })).toHaveAttribute('data-zoom', '1')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' })
    expect(await screen.findByRole('dialog', { name: 'dec-one.jpg' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })

    // Last photo is not previewable: thumbnail placeholder + Download.
    const last = await screen.findByRole('dialog', { name: 'nov-one.heic' })
    expect(within(last).getByText('Preview not available.')).toBeInTheDocument()
    expect(within(last).queryByRole('button', { name: 'Next photo' })).toBeNull()
    expect(within(last).queryByRole('button', { name: 'Zoom in' })).toBeNull()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('swipes between photos on touch when not zoomed', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/photos', { handlers: photosHandlers() })
    await user.click(await screen.findByRole('button', { name: /^dec-one\.jpg, uploaded/ }))
    await screen.findByRole('dialog', { name: 'dec-one.jpg' })
    const stage = screen.getByTestId('photo-stage')
    const touch = { pointerId: 1, pointerType: 'touch', button: 0, clientY: 300 }
    fireEvent.pointerDown(stage, { ...touch, clientX: 300 })
    fireEvent.pointerUp(stage, { ...touch, clientX: 120 })
    expect(await screen.findByRole('dialog', { name: 'dec-two.png' })).toBeInTheDocument()
    fireEvent.pointerDown(stage, { ...touch, clientX: 100 })
    fireEvent.pointerUp(stage, { ...touch, clientX: 260 })
    expect(await screen.findByRole('dialog', { name: 'dec-one.jpg' })).toBeInTheDocument()
  })
})

describe('Videos page', () => {
  const clip = makeFile('v-1', {
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    category: 'video',
    hasThumbnail: true,
    durationSec: 65,
    createdAt: '2026-12-15T12:00:00.000Z',
  })
  const long = makeFile('v-2', {
    name: 'long.mov',
    mimeType: 'video/quicktime',
    category: 'video',
    durationSec: 3723,
    createdAt: '2026-12-14T12:00:00.000Z',
  })

  it('shows cards with duration badges and thumbnails', async () => {
    await renderAppRoute('/videos', {
      handlers: { 'GET /files': () => jsonResponse({ data: [clip, long], meta: {} }) },
    })
    const badges = await screen.findAllByTestId('duration-badge')
    expect(badges.map((b) => b.textContent)).toEqual(['1:05', '1:02:03'])
    expect(screen.getByText('Duration 1 minute 5 seconds')).toBeInTheDocument()
    const card = screen.getByRole('button', { name: /clip\.mp4/ })
    expect(card.querySelector('img')).toHaveAttribute('src', '/api/v1/files/v-1/thumbnail')
    const longCard = screen.getByRole('button', { name: /long\.mov/ })
    expect(within(longCard).getByTestId('thumbnail-placeholder')).toBeInTheDocument()
  })

  it('plays inline with native controls, fullscreen and a codec error message', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/videos', {
      handlers: { 'GET /files': () => jsonResponse({ data: [clip], meta: {} }) },
    })
    await user.click(await screen.findByRole('button', { name: /clip\.mp4/ }))
    const dialog = await screen.findByRole('dialog', { name: 'clip.mp4' })
    const video = dialog.querySelector('video') as HTMLVideoElement
    expect(video).toHaveAttribute('src', '/api/v1/files/v-1/preview')
    expect(video).toHaveAttribute('controls')
    expect(video).toHaveAttribute('playsinline')
    expect(video).toHaveAttribute('preload', 'metadata')

    const requestFullscreen = vi.fn(async () => undefined)
    Object.defineProperty(video, 'requestFullscreen', { value: requestFullscreen })
    await user.click(within(dialog).getByRole('button', { name: 'Full screen' }))
    expect(requestFullscreen).toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: 'Details' }))
    expect(within(dialog).getByText('1 minute 5 seconds')).toBeInTheDocument()

    fireEvent.error(video)
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      "This video format can't be played in your browser. Download it instead.",
    )
    await user.click(within(dialog).getAllByRole('button', { name: 'Download' })[0])
    expect(assignLocation).toHaveBeenCalledWith('/api/v1/files/v-1/download')
  })
})
