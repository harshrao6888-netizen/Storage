import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  UploadManager,
  UPLOAD_CONCURRENCY,
  type UploadEvent,
} from '@/features/uploads/upload-manager'
import { setCsrfToken } from '@/services/api'
import {
  errorResponse,
  jsonResponse,
  mockApi,
  TEST_CSRF_TOKEN,
  uploadPolicy,
  type ApiHandlers,
} from '@/test/api-mock'
import { FakeXHR, installFakeXHR, lastXHR } from '@/test/fake-xhr'

/** base64(SHA-256("hello")) */
const HELLO_SHA256_B64 = 'LPJNul+wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ='

const S3_URL = 'https://bucket.s3.eu-west-1.amazonaws.com/'
const S3_FIELDS = {
  key: 'uploads/u-1/object',
  'Content-Type': 'image/jpeg',
  Policy: 'cG9saWN5',
  'X-Amz-Signature': 'sig',
}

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
  hasThumbnail: false,
}

function helloFile(name = 'a.jpg', type = 'image/jpeg') {
  return new File(['hello'], name, { type })
}

let initiateCount = 0

function handlers(overrides: ApiHandlers = {}): ApiHandlers {
  return {
    'GET /uploads/policy': () => jsonResponse({ data: uploadPolicy }),
    'POST /uploads/initiate': () => {
      initiateCount += 1
      return jsonResponse(
        {
          data: {
            uploadId: `up-${initiateCount}`,
            fileId: 'f-1',
            method: 'POST',
            url: S3_URL,
            fields: S3_FIELDS,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        },
        201,
      )
    },
    'POST /uploads/up-1/complete': () => jsonResponse({ data: { file: fileDto } }),
    'POST /uploads/up-2/complete': () => jsonResponse({ data: { file: fileDto } }),
    'POST /uploads/up-1/abort': () => jsonResponse({ data: { status: 'ABORTED' } }),
    ...overrides,
  }
}

function calls(fetchMock: ReturnType<typeof mockApi>, method: string, path: string) {
  return fetchMock.mock.calls.filter(
    ([url, init]) =>
      String(url).split('?')[0] === `/api/v1${path}` && (init?.method ?? 'GET') === method,
  )
}

function setup(overrides: ApiHandlers = {}) {
  const fetchMock = mockApi(handlers(overrides))
  const manager = new UploadManager({
    retryDelaysMs: [0, 0, 0],
    makeThumbnail: vi.fn(async () => null),
  })
  const events: UploadEvent[] = []
  manager.onEvent((event) => events.push(event))
  const item = (i = 0) => manager.getSnapshot().items[i]
  return { fetchMock, manager, events, item }
}

beforeEach(() => {
  initiateCount = 0
  installFakeXHR()
  setCsrfToken(TEST_CSRF_TOKEN)
})

describe('pre-validation', () => {
  it('rejects a disallowed extension without calling initiate', async () => {
    const { fetchMock, manager, item } = setup()
    manager.addFiles([helloFile('evil.exe', 'application/octet-stream')])
    await vi.waitFor(() => expect(item().status).toBe('failed'))
    expect(item().error).toBe("This file type isn't supported.")
    expect(item().retryable).toBe(false)
    expect(calls(fetchMock, 'POST', '/uploads/initiate')).toHaveLength(0)
    expect(FakeXHR.instances).toHaveLength(0)
  })

  it('rejects a file above the size limit without calling initiate', async () => {
    const { fetchMock, manager, item } = setup({
      'GET /uploads/policy': () => jsonResponse({ data: { ...uploadPolicy, maxFileSizeBytes: 4 } }),
    })
    manager.addFiles([helloFile()])
    await vi.waitFor(() => expect(item().status).toBe('failed'))
    expect(item().error).toBe("Files larger than 4 B aren't supported yet.")
    expect(calls(fetchMock, 'POST', '/uploads/initiate')).toHaveLength(0)
  })
})

describe('upload pipeline', () => {
  it('hashes, initiates, posts to S3 and completes', async () => {
    const { fetchMock, manager, events, item } = setup()
    manager.addFiles([helloFile()])
    expect(manager.getSnapshot().panelOpen).toBe(true)

    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(1))
    const [initiate] = calls(fetchMock, 'POST', '/uploads/initiate')
    expect(JSON.parse(String(initiate[1]?.body))).toEqual({
      fileName: 'a.jpg',
      sizeBytes: 5,
      mimeType: 'image/jpeg',
      checksumSha256: HELLO_SHA256_B64,
      folderId: 'ROOT',
    })
    expect(new Headers(initiate[1]?.headers).get('X-CSRF-Token')).toBe(TEST_CSRF_TOKEN)

    const xhr = lastXHR()
    expect(xhr.method).toBe('POST')
    expect(xhr.url).toBe(S3_URL)
    expect(xhr.withCredentials).toBe(false)
    expect(xhr.headers).toEqual({})
    const keys = [...(xhr.body as FormData).keys()]
    expect(keys).toEqual([...Object.keys(S3_FIELDS), 'file'])
    const form = xhr.body as FormData
    for (const [key, value] of Object.entries(S3_FIELDS)) {
      expect(form.get(key)).toBe(value)
    }
    expect((form.get('file') as File).name).toBe('a.jpg')

    expect(item().status).toBe('uploading')
    xhr.progress(2, 5)
    expect(item().progress).toBeCloseTo(0.4)

    xhr.respond(204)
    await vi.waitFor(() => expect(item().status).toBe('done'))
    expect(calls(fetchMock, 'POST', '/uploads/up-1/complete')).toHaveLength(1)
    expect(events.map((e) => e.type)).toEqual(['file-completed', 'batch-finished'])
    expect(events[1]).toMatchObject({ completed: 1, failed: 0 })
  })

  it('sends an empty mimeType when the browser does not know the type', async () => {
    const { fetchMock, manager } = setup()
    manager.addFiles([new File(['hello'], 'scan.pdf')])
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(1))
    const [initiate] = calls(fetchMock, 'POST', '/uploads/initiate')
    expect(JSON.parse(String(initiate[1]?.body)).mimeType).toBe('')
  })

  it('aborts the server upload when S3 fails, and retry starts over with a new initiate', async () => {
    const { fetchMock, manager, item } = setup()
    manager.addFiles([helloFile()])
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(1))

    lastXHR().respond(403)
    await vi.waitFor(() => expect(item().status).toBe('failed'))
    expect(item().error).toBe('Upload failed.')
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/uploads/up-1/abort')).toHaveLength(1))

    manager.retry(item().id)
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(2))
    expect(calls(fetchMock, 'POST', '/uploads/initiate')).toHaveLength(2)
    lastXHR().respond(204)
    await vi.waitFor(() => expect(item().status).toBe('done'))
    expect(calls(fetchMock, 'POST', '/uploads/up-2/complete')).toHaveLength(1)
  })

  it('cancel during transfer aborts the XHR and the server upload', async () => {
    const { fetchMock, manager, events, item } = setup()
    manager.addFiles([helloFile()])
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(1))

    manager.cancel(item().id)
    expect(lastXHR().aborted).toBe(true)
    expect(item().status).toBe('canceled')
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/uploads/up-1/abort')).toHaveLength(1))
    expect(calls(fetchMock, 'POST', '/uploads/up-1/complete')).toHaveLength(0)
    await vi.waitFor(() =>
      expect(events.find((e) => e.type === 'batch-finished')).toMatchObject({ canceled: 1 }),
    )
    expect(item().status).toBe('canceled')
  })

  it('cancel while initiate is in flight still releases the server reservation', async () => {
    let respond: (r: Response) => void = () => undefined
    const { fetchMock, manager, item } = setup({
      'POST /uploads/initiate': () =>
        new Promise<Response>((resolve) => {
          respond = resolve
        }),
    })
    manager.addFiles([helloFile()])
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/uploads/initiate')).toHaveLength(1))

    manager.cancel(item().id)
    expect(item().status).toBe('canceled')
    // The server finishes reserving after the user clicked cancel.
    respond(
      jsonResponse(
        {
          data: {
            uploadId: 'up-1',
            fileId: 'f-1',
            url: S3_URL,
            fields: S3_FIELDS,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        },
        201,
      ),
    )
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/uploads/up-1/abort')).toHaveLength(1))
    expect(FakeXHR.instances).toHaveLength(0) // nothing was sent to S3
    expect(item().status).toBe('canceled')
  })

  it('retries complete on 409 UPLOAD_NOT_RECEIVED', async () => {
    let attempts = 0
    const { fetchMock, manager, item } = setup({
      'POST /uploads/up-1/complete': () => {
        attempts += 1
        return attempts < 3
          ? errorResponse(409, 'UPLOAD_NOT_RECEIVED')
          : jsonResponse({ data: { file: fileDto } })
      },
    })
    manager.addFiles([helloFile()])
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(1))
    lastXHR().respond(204)
    await vi.waitFor(() => expect(item().status).toBe('done'))
    expect(calls(fetchMock, 'POST', '/uploads/up-1/complete')).toHaveLength(3)
  })

  it('gives up after repeated UPLOAD_NOT_RECEIVED', async () => {
    const { fetchMock, manager, item } = setup({
      'POST /uploads/up-1/complete': () => errorResponse(409, 'UPLOAD_NOT_RECEIVED'),
    })
    manager.addFiles([helloFile()])
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(1))
    lastXHR().respond(204)
    await vi.waitFor(() => expect(item().status).toBe('failed'))
    expect(calls(fetchMock, 'POST', '/uploads/up-1/complete')).toHaveLength(4)
    expect(item().error).toBe("The file didn't reach storage. Try again.")
  })

  it('shows a final, friendly message on 422 UPLOAD_VERIFICATION_FAILED', async () => {
    const { fetchMock, manager, item } = setup({
      'POST /uploads/up-1/complete': () =>
        errorResponse(422, 'UPLOAD_VERIFICATION_FAILED', 'raw server detail: magic bytes'),
    })
    manager.addFiles([helloFile()])
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(1))
    lastXHR().respond(204)
    await vi.waitFor(() => expect(item().status).toBe('failed'))
    expect(calls(fetchMock, 'POST', '/uploads/up-1/complete')).toHaveLength(1)
    expect(item().error).toBe("The file couldn't be verified. Its contents may not match its type.")
    expect(item().error).not.toContain('raw server detail')
    expect(item().retryable).toBe(false)
  })

  it.each([
    [413, 'QUOTA_EXCEEDED', 'Not enough storage space for this file.'],
    [415, 'UNSUPPORTED_FILE_TYPE', "This file type isn't supported."],
    [429, 'RATE_LIMITED', 'Too many uploads right now. Try again shortly.'],
  ])('maps initiate %i %s to a friendly message', async (status, code, message) => {
    const { manager, item } = setup({
      'POST /uploads/initiate': () => errorResponse(status, code, 'internal detail'),
    })
    manager.addFiles([helloFile()])
    await vi.waitFor(() => expect(item().status).toBe('failed'))
    expect(item().error).toBe(message)
    expect(FakeXHR.instances).toHaveLength(0)
  })

  it(`runs at most ${UPLOAD_CONCURRENCY} uploads at once`, async () => {
    const { manager } = setup({
      'POST /uploads/initiate': () => {
        initiateCount += 1
        return jsonResponse(
          {
            data: {
              uploadId: `up-${initiateCount}`,
              fileId: `f-${initiateCount}`,
              url: S3_URL,
              fields: S3_FIELDS,
              expiresAt: new Date().toISOString(),
            },
          },
          201,
        )
      },
    })
    manager.addFiles([1, 2, 3, 4, 5].map((n) => helloFile(`${n}.jpg`)))
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(UPLOAD_CONCURRENCY))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(FakeXHR.instances).toHaveLength(UPLOAD_CONCURRENCY)
    expect(manager.getSnapshot().items.filter((i) => i.status === 'queued')).toHaveLength(2)

    FakeXHR.instances[0].respond(500)
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(UPLOAD_CONCURRENCY + 1))
  })

  it('cancelAll aborts in-flight transfers and clears the queue without API calls', async () => {
    const { fetchMock, manager } = setup()
    manager.addFiles([helloFile('1.jpg'), helloFile('2.jpg')])
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(2))
    const before = fetchMock.mock.calls.length

    manager.cancelAll()
    expect(FakeXHR.instances.every((xhr) => xhr.aborted)).toBe(true)
    expect(manager.getSnapshot()).toEqual({ items: [], panelOpen: false })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(fetchMock.mock.calls.length).toBe(before)
  })

  it('refuses a non-https upload URL', async () => {
    const { manager, item } = setup({
      'POST /uploads/initiate': () =>
        jsonResponse(
          {
            data: {
              uploadId: 'up-1',
              fileId: 'f-1',
              url: 'javascript:alert(1)',
              fields: {},
              expiresAt: new Date().toISOString(),
            },
          },
          201,
        ),
    })
    manager.addFiles([helloFile()])
    await vi.waitFor(() => expect(item().status).toBe('failed'))
    expect(FakeXHR.instances[0]?.body ?? null).toBeNull()
  })
})
