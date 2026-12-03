import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { uploadManager } from '@/features/uploads/upload-manager'
import { jsonResponse, type ApiHandlers } from '@/test/api-mock'
import { FakeXHR, installFakeXHR, lastXHR } from '@/test/fake-xhr'
import { renderAppRoute } from '@/test/render'
import { assignLocation } from '@/utils/navigation'

vi.mock('@/utils/navigation', () => ({ assignLocation: vi.fn() }))

const fileDto = {
  id: 'f-1',
  name: 'a.jpg',
  mimeType: 'image/jpeg',
  category: 'photo',
  sizeBytes: 5,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  isStarred: false,
  folderId: 'ROOT',
  previewable: true,
}

const uploadHandlers: ApiHandlers = {
  'POST /uploads/initiate': () =>
    jsonResponse(
      {
        data: {
          uploadId: 'up-1',
          fileId: 'f-1',
          url: 'https://bucket.s3.amazonaws.com/',
          fields: { key: 'k', policy: 'p' },
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      },
      201,
    ),
  'POST /uploads/up-1/complete': () => jsonResponse({ data: { file: fileDto } }),
  'POST /uploads/up-1/abort': () => jsonResponse({ data: { status: 'ABORTED' } }),
  'POST /auth/logout': () =>
    jsonResponse({ data: { logoutUrl: 'https://auth.example.com/logout' } }),
}

function helloFile(name = 'a.jpg') {
  return new File(['hello'], name, { type: 'image/jpeg' })
}

async function chooseFiles(files: File[]) {
  const user = userEvent.setup()
  const input = screen.getAllByTestId('upload-input')[0] as HTMLInputElement
  await user.upload(input, files)
  return user
}

beforeEach(() => {
  installFakeXHR()
  vi.mocked(assignLocation).mockClear()
})

describe('uploading from the New menu', () => {
  it('builds the accept list from the policy and opens the picker from the menu', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/drive', { handlers: uploadHandlers })
    const input = screen.getAllByTestId('upload-input')[0] as HTMLInputElement
    await waitFor(() => expect(input.accept).toContain('.jpg'))
    expect(input.accept).toContain('image/jpeg')
    expect(input.accept).toContain('.pdf')
    expect(input.multiple).toBe(true)

    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    await user.click(screen.getByRole('button', { name: 'New' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Upload files' }))
    expect(click).toHaveBeenCalled()
  })

  it('shows progress, completes, refreshes files and storage, and toasts', async () => {
    const { queryClient } = await renderAppRoute('/drive', { handlers: uploadHandlers })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await chooseFiles([helloFile()])

    const panel = await screen.findByRole('region', { name: 'Uploads' })
    expect(within(panel).getByText('a.jpg')).toBeInTheDocument()
    await waitFor(() => expect(FakeXHR.instances).toHaveLength(1))
    lastXHR().progress(1, 2)
    expect(await within(panel).findByText('Uploading 50%')).toBeInTheDocument()
    expect(
      within(panel).getByRole('progressbar', { name: 'Upload progress for a.jpg' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Uploads: 1 active upload, 50% complete' }),
    ).toBeInTheDocument()

    lastXHR().respond(204)
    expect(await within(panel).findByText('Uploaded')).toBeInTheDocument()
    expect(await screen.findByText('1 file uploaded')).toBeInTheDocument()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['files'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['storage'] })
    // Polite live region announcement.
    expect(screen.getByText('Uploaded a.jpg')).toHaveAttribute('aria-live', 'polite')

    fireEvent.click(within(panel).getByRole('button', { name: 'Clear finished' }))
    expect(screen.queryByRole('region', { name: 'Uploads' })).not.toBeInTheDocument()
  })

  it('shows pre-validation errors without retry', async () => {
    await renderAppRoute('/drive', { handlers: uploadHandlers })
    const user = userEvent.setup({ applyAccept: false })
    await user.upload(screen.getAllByTestId('upload-input')[0] as HTMLInputElement, [
      new File(['x'], 'tool.exe', { type: 'application/octet-stream' }),
    ])
    const panel = await screen.findByRole('region', { name: 'Uploads' })
    expect(await within(panel).findByText("This file type isn't supported.")).toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: /Retry/ })).not.toBeInTheDocument()
  })

  it('cancels and retries from the panel', async () => {
    const { fetchMock } = await renderAppRoute('/drive', { handlers: uploadHandlers })
    await chooseFiles([helloFile()])
    const panel = await screen.findByRole('region', { name: 'Uploads' })
    await waitFor(() => expect(FakeXHR.instances).toHaveLength(1))

    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel upload of a.jpg' }))
    expect(lastXHR().aborted).toBe(true)
    expect(await within(panel).findByText('Canceled')).toBeInTheDocument()
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url) === '/api/v1/uploads/up-1/abort'),
      ).toBe(true),
    )

    fireEvent.click(within(panel).getByRole('button', { name: 'Retry upload of a.jpg' }))
    await waitFor(() => expect(FakeXHR.instances).toHaveLength(2))
    lastXHR().respond(204)
    expect(await within(panel).findByText('Uploaded')).toBeInTheDocument()
  })

  it('accepts files dropped on the main content area', async () => {
    await renderAppRoute('/drive', { handlers: uploadHandlers })
    const zone = screen.getByTestId('upload-drop-zone')
    const dataTransfer = { types: ['Files'], files: [helloFile('dropped.jpg')], dropEffect: '' }

    fireEvent.dragEnter(zone, { dataTransfer })
    expect(screen.getByText('Drop files to upload')).toBeInTheDocument()
    fireEvent.drop(zone, { dataTransfer })
    expect(screen.queryByText('Drop files to upload')).not.toBeInTheDocument()

    const panel = await screen.findByRole('region', { name: 'Uploads' })
    expect(within(panel).getByText('dropped.jpg')).toBeInTheDocument()
  })
})

describe('uploading into a folder', () => {
  it('sends the open folder as folderId and falls back to ROOT elsewhere', async () => {
    const { fetchMock } = await renderAppRoute('/drive/folders/folder-9', {
      handlers: {
        ...uploadHandlers,
        'GET /folders/folder-9/contents': () =>
          jsonResponse({
            data: {
              folder: {
                id: 'folder-9',
                name: 'Holiday',
                parentId: 'ROOT',
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
              breadcrumbs: [{ id: 'folder-9', name: 'Holiday' }],
              folders: [],
              files: [],
            },
            meta: {},
          }),
      },
    })
    await screen.findByRole('heading', { level: 1, name: 'Holiday' })
    await chooseFiles([helloFile()])
    await waitFor(() => expect(FakeXHR.instances).toHaveLength(1))
    const initiate = fetchMock.mock.calls.find(
      ([url]) => String(url) === '/api/v1/uploads/initiate',
    )
    expect(JSON.parse(String(initiate?.[1]?.body)).folderId).toBe('folder-9')

    // Drag and drop inside the folder targets it too.
    const zone = screen.getByTestId('upload-drop-zone')
    const dataTransfer = { types: ['Files'], files: [helloFile('b.jpg')], dropEffect: '' }
    fireEvent.dragEnter(zone, { dataTransfer })
    expect(screen.getByText('They will be added to this folder.')).toBeInTheDocument()
    fireEvent.drop(zone, { dataTransfer })
    await waitFor(() => expect(FakeXHR.instances).toHaveLength(2))
    const bodies = fetchMock.mock.calls
      .filter(([url]) => String(url) === '/api/v1/uploads/initiate')
      .map(([, init]) => JSON.parse(String(init?.body)).folderId)
    expect(bodies).toEqual(['folder-9', 'folder-9'])
  })
})

describe('session end', () => {
  it('aborts in-flight uploads and clears the queue on sign out', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/drive', { handlers: uploadHandlers })
    await chooseFiles([helloFile('1.jpg'), helloFile('2.jpg')])
    await waitFor(() => expect(FakeXHR.instances).toHaveLength(2))

    await user.click(screen.getByRole('button', { name: 'Account menu' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }))

    await waitFor(() => expect(assignLocation).toHaveBeenCalled())
    expect(FakeXHR.instances.every((xhr) => xhr.aborted)).toBe(true)
    expect(uploadManager.getSnapshot().items).toHaveLength(0)
  })

  it('never writes upload data to web storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    await renderAppRoute('/drive', { handlers: uploadHandlers })
    await chooseFiles([helloFile()])
    await waitFor(() => expect(FakeXHR.instances).toHaveLength(1))
    lastXHR().respond(204)
    await screen.findByText('Uploaded')
    for (const [key, value] of setItem.mock.calls) {
      expect(`${key}${value}`).not.toMatch(/a\.jpg|s3\.amazonaws|up-1/)
    }
  })
})
