import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { VERSIONS_RETAINED_MESSAGE } from '@/features/trash/messages'
import { errorResponse, jsonResponse, type ApiHandlers } from '@/test/api-mock'
import { requestBodies } from '@/test/fixtures'
import { renderAppRoute } from '@/test/render'
import type { TrashItemDto } from '@/types/api'

const trashedFolder: TrashItemDto = {
  type: 'folder',
  id: 'tf-1',
  name: 'Old projects',
  deletedAt: '2026-11-20T09:00:00.000Z',
  originalParentId: 'gone-parent',
}
const trashedFile: TrashItemDto = {
  type: 'file',
  id: 'tfile-1',
  name: 'draft.pdf',
  deletedAt: '2026-11-21T09:00:00.000Z',
  originalParentId: 'ROOT',
  sizeBytes: 3 * 1024 * 1024,
  mimeType: 'application/pdf',
  category: 'document',
}

function trashHandlers(extra: ApiHandlers = {}): ApiHandlers {
  return {
    'GET /trash': () => jsonResponse({ data: [trashedFile, trashedFolder], meta: {} }),
    ...extra,
  }
}

describe('TrashPage', () => {
  it('shows the empty state', async () => {
    await renderAppRoute('/trash')
    expect(await screen.findByRole('heading', { name: 'Trash is empty' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /empty trash/i })).not.toBeInTheDocument()
  })

  it('lists trashed items with type, deleted date and size', async () => {
    await renderAppRoute('/trash', { handlers: trashHandlers() })
    const list = await screen.findByRole('list', { name: 'Trashed items' })
    const [fileRow, folderRow] = within(list).getAllByRole('listitem')
    expect(within(fileRow).getByText('draft.pdf')).toBeInTheDocument()
    expect(within(fileRow).getByText(/3 MB · Deleted/)).toBeInTheDocument()
    expect(within(folderRow).getByText(/Folder · Deleted/)).toBeInTheDocument()
  })

  it('restores an item and explains when it went back to My Drive', async () => {
    const user = userEvent.setup()
    const { fetchMock, queryClient } = await renderAppRoute('/trash', {
      handlers: trashHandlers({
        'POST /trash/tf-1/restore': () =>
          jsonResponse({ data: { type: 'folder', restoredTo: 'ROOT' } }),
      }),
    })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await user.click(await screen.findByRole('button', { name: 'Restore Old projects' }))
    expect(
      await screen.findByText(
        'Restored “Old projects” to My Drive because its original folder no longer exists',
      ),
    ).toBeInTheDocument()
    expect(requestBodies(fetchMock, 'POST', '/trash/tf-1/restore')).toEqual([{}])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['trash'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['folders'] })
  })

  it('confirms before deleting forever, focusing Cancel, and is honest about versioning', async () => {
    const user = userEvent.setup()
    const { fetchMock } = await renderAppRoute('/trash', {
      handlers: trashHandlers({
        'DELETE /trash/tf-1/permanent': () =>
          jsonResponse({ data: { deletedFiles: 4, deletedFolders: 2, versionsRetained: true } }),
      }),
    })
    await user.click(await screen.findByRole('button', { name: 'Delete Old projects forever' }))
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete “Old projects” forever?',
    })
    expect(within(dialog).getByText(/can't be undone from the app/)).toBeInTheDocument()
    expect(within(dialog).getByText(/Everything inside this folder/)).toBeInTheDocument()
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus(),
    )
    expect(requestBodies(fetchMock, 'DELETE', '/trash/tf-1/permanent')).toHaveLength(0)

    await user.click(within(dialog).getByRole('button', { name: 'Delete forever' }))
    expect((await screen.findAllByText(VERSIONS_RETAINED_MESSAGE)).length).toBeGreaterThan(0)
    expect(requestBodies(fetchMock, 'DELETE', '/trash/tf-1/permanent')).toEqual([{ confirm: true }])
    expect(document.body.textContent).not.toMatch(/destroyed|permanently erased|gone forever/i)
    expect(screen.queryByText(/Deleted “Old projects” forever/)).not.toBeInTheDocument()
  })

  it('cancelling the confirmation does not delete', async () => {
    const user = userEvent.setup()
    const { fetchMock } = await renderAppRoute('/trash', { handlers: trashHandlers() })
    await user.click(await screen.findByRole('button', { name: 'Delete draft.pdf forever' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).queryByText(/Everything inside/)).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(requestBodies(fetchMock, 'DELETE', '/trash/tfile-1/permanent')).toHaveLength(0)
  })

  it('reports a plain permanent delete when no versions are retained', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/trash', {
      handlers: trashHandlers({
        'DELETE /trash/tfile-1/permanent': () =>
          jsonResponse({ data: { deletedFiles: 1, deletedFolders: 0, versionsRetained: false } }),
      }),
    })
    await user.click(await screen.findByRole('button', { name: 'Delete draft.pdf forever' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete forever' }))
    expect(await screen.findByText('Deleted “draft.pdf” forever')).toBeInTheDocument()
    expect(screen.queryByText(VERSIONS_RETAINED_MESSAGE)).not.toBeInTheDocument()
  })

  it('maps a missing item to a friendly error', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/trash', {
      handlers: trashHandlers({
        'POST /trash/tfile-1/restore': () => errorResponse(404, 'NOT_FOUND'),
      }),
    })
    await user.click(await screen.findByRole('button', { name: 'Restore draft.pdf' }))
    expect(await screen.findByText('This item is no longer in the trash.')).toBeInTheDocument()
  })
})
