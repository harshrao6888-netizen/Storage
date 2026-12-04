import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { errorResponse, jsonResponse, type ApiHandlers } from '@/test/api-mock'
import {
  contentsResponse,
  escapeRegExp,
  makeFile,
  makeFolder,
  requestBodies,
} from '@/test/fixtures'
import { renderAppRoute } from '@/test/render'

vi.mock('@/utils/navigation', () => ({ assignLocation: vi.fn() }))

const alpha = makeFolder('fa', { name: 'Alpha' })
const beach = makeFile('photo-1', { name: 'beach.jpg' })
const notes = makeFile('doc-1', {
  name: 'notes.pdf',
  mimeType: 'application/pdf',
  category: 'document',
})
const clip = makeFile('video-1', { name: 'clip.mp4', mimeType: 'video/mp4', category: 'video' })

function rootHandlers(extra: ApiHandlers = {}): ApiHandlers {
  return {
    'GET /folders/ROOT/contents': () =>
      contentsResponse({ folders: [alpha], files: [beach, notes, clip] }),
    'GET /folders/fa/contents': () =>
      contentsResponse({ folder: alpha, breadcrumbs: [{ id: 'fa', name: 'Alpha' }] }),
    ...extra,
  }
}

async function openItemMenu(name: string) {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: `Actions for ${name}` }))
  const menu = await screen.findByRole('menu')
  return { user, menu }
}

async function chooseMenuItem(itemName: string, action: string | RegExp) {
  const { user, menu } = await openItemMenu(itemName)
  await user.click(within(menu).getByRole('menuitem', { name: action }))
  return user
}

describe('new folder', () => {
  it('creates a folder in the current folder from the page and the New menu', async () => {
    const user = userEvent.setup()
    let created = 0
    const { fetchMock, queryClient } = await renderAppRoute('/drive/folders/fa', {
      handlers: rootHandlers({
        'POST /folders': (init) => {
          created += 1
          const body = JSON.parse(String(init?.body))
          return jsonResponse({ data: makeFolder(`new-${created}`, body) }, 201)
        },
      }),
    })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await screen.findByRole('heading', { level: 1, name: 'Alpha' })

    await user.click(screen.getByRole('button', { name: 'New folder' }))
    const dialog = await screen.findByRole('dialog', { name: 'New folder' })
    const input = within(dialog).getByLabelText('Folder name')
    await waitFor(() => expect(input).toHaveFocus())
    await user.clear(input)
    await user.type(input, '  Reports  ')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))

    expect(await screen.findByText('Created folder “Reports”')).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'POST', '/folders')).toEqual([
      { name: 'Reports', parentId: 'fa' },
    ])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['folders'] })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // The sidebar New menu targets the same folder.
    await user.click(screen.getByRole('button', { name: 'New' }))
    await user.click(await screen.findByRole('menuitem', { name: 'New folder' }))
    const again = await screen.findByRole('dialog', { name: 'New folder' })
    await user.click(within(again).getByRole('button', { name: 'Create' }))
    await waitFor(() =>
      expect(requestBodies(fetchMock, 'POST', '/folders').at(-1)).toEqual({
        name: 'Untitled folder',
        parentId: 'fa',
      }),
    )
  })

  it('validates the name before posting', async () => {
    const user = userEvent.setup()
    const { fetchMock } = await renderAppRoute('/drive', { handlers: rootHandlers() })
    await screen.findByText('beach.jpg')
    await user.click(screen.getByRole('button', { name: 'New folder' }))
    const dialog = await screen.findByRole('dialog', { name: 'New folder' })
    await user.clear(within(dialog).getByLabelText('Folder name'))
    await user.type(within(dialog).getByLabelText('Folder name'), '   ')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter a name.')
    expect(requestBodies(fetchMock, 'POST', '/folders')).toHaveLength(0)
  })
})

describe('rename', () => {
  it('prefills the name, selects it without the extension and patches the file', async () => {
    const { fetchMock, queryClient } = await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'PATCH /files/photo-1': () => jsonResponse({ data: { ...beach, name: 'shore.jpg' } }),
      }),
    })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const user = await chooseMenuItem('beach.jpg', 'Rename')

    const dialog = await screen.findByRole('dialog', { name: 'Rename' })
    const input = within(dialog).getByLabelText('Name') as HTMLInputElement
    expect(input.value).toBe('beach.jpg')
    await waitFor(() => expect(input).toHaveFocus())
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5])

    await user.keyboard('shore')
    expect(input.value).toBe('shore.jpg')
    await user.keyboard('{Enter}')

    expect(await screen.findByText('Renamed')).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'PATCH', '/files/photo-1')).toEqual([{ name: 'shore.jpg' }])
    for (const key of ['files', 'folders', 'recent', 'starred', 'search']) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] })
    }
  })

  it('renames folders through PATCH /folders/:id', async () => {
    const { fetchMock } = await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'PATCH /folders/fa': () => jsonResponse({ data: { ...alpha, name: 'Omega' } }),
      }),
    })
    const user = await chooseMenuItem('Alpha', 'Rename')
    const dialog = await screen.findByRole('dialog', { name: 'Rename' })
    const input = within(dialog).getByLabelText('Name')
    await user.clear(input)
    await user.type(input, 'Omega')
    await user.click(within(dialog).getByRole('button', { name: 'Rename' }))
    await screen.findByText('Renamed')
    expect(requestBodies(fetchMock, 'PATCH', '/folders/fa')).toEqual([{ name: 'Omega' }])
  })

  it('shows a friendly message on a 409 conflict and keeps the dialog open', async () => {
    await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'PATCH /files/photo-1': () => errorResponse(409, 'CONFLICT', 'raw server detail'),
      }),
    })
    const user = await chooseMenuItem('beach.jpg', 'Rename')
    const dialog = await screen.findByRole('dialog', { name: 'Rename' })
    await user.keyboard('shore{Enter}')
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This item changed while you were working. Refresh and try again.',
    )
    expect(screen.queryByText('raw server detail')).not.toBeInTheDocument()
  })
})

describe('star and trash', () => {
  it('stars a file from its menu', async () => {
    const { fetchMock } = await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'PATCH /files/photo-1': () => jsonResponse({ data: { ...beach, isStarred: true } }),
      }),
    })
    await chooseMenuItem('beach.jpg', 'Star')
    expect(await screen.findByText('Starred “beach.jpg”')).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'PATCH', '/files/photo-1')).toEqual([{ isStarred: true }])
  })

  it('moves an item to trash with an Undo that restores it', async () => {
    const { fetchMock, queryClient } = await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'DELETE /folders/fa': () => jsonResponse({ data: { trashed: true } }),
        'POST /trash/fa/restore': () =>
          jsonResponse({ data: { type: 'folder', restoredTo: 'ROOT' } }),
      }),
    })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const user = await chooseMenuItem('Alpha', 'Move to trash')

    expect(await screen.findByText('“Alpha” moved to trash')).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'DELETE', '/folders/fa')).toHaveLength(1)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['trash'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['storage'] })

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Restored “Alpha”')).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'POST', '/trash/fa/restore')).toEqual([{}])
  })

  it('trashes the focused item with the Delete key and opens a right-click menu', async () => {
    const { fetchMock } = await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'DELETE /files/doc-1': () => jsonResponse({ data: { trashed: true } }),
      }),
    })
    const user = userEvent.setup()
    const open = await screen.findByRole('button', { name: /^notes\.pdf/ })

    fireEvent.contextMenu(open)
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    open.focus()
    await user.keyboard('{Delete}')
    expect(await screen.findByText('“notes.pdf” moved to trash')).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'DELETE', '/files/doc-1')).toHaveLength(1)
  })
})

describe('move', () => {
  it('moves a file into a folder chosen in the picker', async () => {
    const { fetchMock } = await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'PATCH /files/photo-1': () => jsonResponse({ data: { ...beach, folderId: 'fa' } }),
      }),
    })
    const user = await chooseMenuItem('beach.jpg', 'Move to…')
    const dialog = await screen.findByRole('dialog', { name: 'Move item' })
    // Already in My Drive: moving "here" is pointless.
    expect(await within(dialog).findByRole('button', { name: 'Open Alpha' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Move here' })).toBeDisabled()

    await user.click(within(dialog).getByRole('button', { name: 'Open Alpha' }))
    const path = within(dialog).getByRole('navigation', { name: 'Destination folder path' })
    expect(await within(path).findByText('Alpha')).toHaveAttribute('aria-current', 'location')
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Move here' })).toBeEnabled(),
    )
    await user.click(within(dialog).getByRole('button', { name: 'Move here' }))

    expect(await screen.findByText('Moved “beach.jpg” to “Alpha”')).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'PATCH', '/files/photo-1')).toEqual([{ folderId: 'fa' }])
  })

  it('prevents moving a folder into itself', async () => {
    await renderAppRoute('/drive', { handlers: rootHandlers() })
    await chooseMenuItem('Alpha', 'Move to…')
    const dialog = await screen.findByRole('dialog', { name: 'Move item' })
    expect(
      await within(dialog).findByRole('button', { name: 'Alpha (being moved)' }),
    ).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Move here' })).toBeDisabled()
  })

  it('shows a friendly message when the server rejects a move with 409', async () => {
    const beta = makeFolder('fb', { name: 'Beta' })
    await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'GET /folders/ROOT/contents': () => contentsResponse({ folders: [alpha, beta] }),
        'GET /folders/fb/contents': () =>
          contentsResponse({ folder: beta, breadcrumbs: [{ id: 'fb', name: 'Beta' }] }),
        'PATCH /folders/fa': () => errorResponse(409, 'CONFLICT'),
      }),
    })
    const user = await chooseMenuItem('Alpha', 'Move to…')
    const dialog = await screen.findByRole('dialog', { name: 'Move item' })
    await user.click(await within(dialog).findByRole('button', { name: 'Open Beta' }))
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Move here' })).toBeEnabled(),
    )
    await user.click(within(dialog).getByRole('button', { name: 'Move here' }))
    expect(
      await screen.findByText(/Can't move a folder into itself or one of its own subfolders/),
    ).toBeInTheDocument()
  })
})

describe('multi-select and bulk actions', () => {
  it('selects items with labelled checkboxes and reports partial bulk trash failures', async () => {
    let concurrent = 0
    let maxConcurrent = 0
    const slowDelete = (status: number) => async () => {
      concurrent += 1
      maxConcurrent = Math.max(maxConcurrent, concurrent)
      await new Promise((resolve) => setTimeout(resolve, 5))
      concurrent -= 1
      return status === 200
        ? jsonResponse({ data: { trashed: true } })
        : errorResponse(status, 'INTERNAL_ERROR')
    }
    const { fetchMock } = await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'DELETE /folders/fa': slowDelete(200),
        'DELETE /files/photo-1': slowDelete(200),
        'DELETE /files/doc-1': slowDelete(500),
        'DELETE /files/video-1': slowDelete(200),
      }),
    })
    const user = userEvent.setup()
    await screen.findByText('beach.jpg')

    await user.click(screen.getByRole('checkbox', { name: 'Select beach.jpg' }))
    const bar = await screen.findByRole('toolbar', { name: 'Selection actions' })
    expect(within(bar).getByText('1 selected')).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(within(bar).getByText('4 selected')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Select Alpha' })).toBeChecked()
    expect(within(bar).getByRole('button', { name: 'Download' })).toBeDisabled()

    await user.click(within(bar).getByRole('button', { name: 'Move to trash' }))
    expect(await screen.findByText('3 moved to trash, 1 failed')).toBeInTheDocument()
    expect(maxConcurrent).toBeLessThanOrEqual(3)
    expect(requestBodies(fetchMock, 'DELETE', '/files/doc-1')).toHaveLength(1)
    await waitFor(() =>
      expect(screen.queryByRole('toolbar', { name: 'Selection actions' })).not.toBeInTheDocument(),
    )
  })

  it('bulk moves and stars the selection', async () => {
    const { fetchMock } = await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'PATCH /files/photo-1': () => jsonResponse({ data: beach }),
        'PATCH /files/doc-1': () => jsonResponse({ data: notes }),
      }),
    })
    const user = userEvent.setup()
    await screen.findByText('beach.jpg')
    await user.click(screen.getByRole('checkbox', { name: 'Select beach.jpg' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select notes.pdf' }))
    const bar = screen.getByRole('toolbar', { name: 'Selection actions' })

    await user.click(within(bar).getByRole('button', { name: 'Star' }))
    expect(await screen.findByText('2 starred')).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'PATCH', '/files/doc-1')).toEqual([{ isStarred: true }])

    await user.click(within(bar).getByRole('button', { name: 'Move to…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Move 2 items' })
    await user.click(await within(dialog).findByRole('button', { name: 'Open Alpha' }))
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Move here' })).toBeEnabled(),
    )
    await user.click(within(dialog).getByRole('button', { name: 'Move here' }))
    expect(await screen.findByText('2 moved')).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'PATCH', '/files/photo-1').at(-1)).toEqual({ folderId: 'fa' })
  })
})

describe('preview dialog actions', () => {
  it('stars and trashes from the preview', async () => {
    const { fetchMock } = await renderAppRoute('/drive', {
      handlers: rootHandlers({
        'PATCH /files/photo-1': () => jsonResponse({ data: { ...beach, isStarred: true } }),
        'DELETE /files/photo-1': () => jsonResponse({ data: { trashed: true } }),
      }),
    })
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: new RegExp(`^${escapeRegExp('beach.jpg')}`) }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'beach.jpg' })
    await user.click(within(dialog).getByRole('button', { name: 'Star' }))
    expect(await screen.findByText('Starred “beach.jpg”')).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'PATCH', '/files/photo-1')).toEqual([{ isStarred: true }])

    await user.click(within(dialog).getByRole('button', { name: 'Move to trash' }))
    expect(await screen.findByText('“beach.jpg” moved to trash')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})
