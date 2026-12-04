import { beforeEach, describe, expect, it, vi } from 'vitest'
import { partRange } from '@/features/uploads/multipart'
import {
  LARGE_FILE_CONCURRENCY,
  UploadManager,
  type UploadEvent,
  type UploadManagerDeps,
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
import { FakeXHR, installFakeXHR } from '@/test/fake-xhr'
import { makeFile, requestBodies } from '@/test/fixtures'
import type { PresignPartRequest } from '@/types/api'

/** Synthetic 25-byte "video": three parts of 10, 10 and 5 bytes. */
const CONTENT = 'a'.repeat(10) + 'b'.repeat(10) + 'c'.repeat(5)
const PART_SIZE = 10
const PART_TEXT = ['a'.repeat(10), 'b'.repeat(10), 'c'.repeat(5)]
/** base64(SHA-256(part)) computed independently (Python hashlib). */
const PART_SHA256 = [
  'vyy1imj2hNlaO3jvj2Ycmk5bCegsyPnMiMzpBSjK6yc=',
  'bS/jLcQknvfnNZxth0//u/M16DLkmiaBI24baGr3h5Q=',
  'YwT7/isiVXw0xCpwBWYWeGpzOz0J+zJjCMgT1qtxLsA=',
]

const policy = { ...uploadPolicy, maxFileSizeBytes: 1000, multipartThresholdBytes: 10 }
const fileDto = makeFile('f-1', { name: 'clip.mp4', mimeType: 'video/mp4', category: 'video' })

function bigFile(name = 'clip.mp4') {
  return new File([CONTENT], name, { type: 'video/mp4' })
}

function partUrl(uploadId: string, n: number, round: number) {
  return `https://bucket.s3.eu-west-1.amazonaws.com/obj/${uploadId}?partNumber=${n}&r=${round}`
}

let initiateCount = 0
let presignRound = 0

function handlers(overrides: ApiHandlers = {}): ApiHandlers {
  return {
    'GET /uploads/policy': () => jsonResponse({ data: policy }),
    'POST /uploads/initiate': () => {
      initiateCount += 1
      return jsonResponse(
        {
          data: {
            uploadId: `up-${initiateCount}`,
            fileId: 'f-1',
            method: 'MULTIPART',
            partSizeBytes: PART_SIZE,
            partCount: 3,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          },
        },
        201,
      )
    },
    'POST /uploads/up-1/parts/presign': (init, url) => {
      presignRound += 1
      const uploadId = url.pathname.split('/')[4]
      const { parts } = JSON.parse(String(init?.body)) as { parts: PresignPartRequest[] }
      return jsonResponse({
        data: {
          parts: parts.map((part) => ({
            partNumber: part.partNumber,
            url: partUrl(uploadId, part.partNumber, presignRound),
            headers: {
              'x-amz-checksum-sha256': part.checksumSha256,
              'x-amz-sdk-checksum-algorithm': 'SHA256',
            },
          })),
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
        },
      })
    },
    'POST /uploads/up-1/complete': () => jsonResponse({ data: { file: fileDto } }),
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

function puts() {
  return FakeXHR.instances.filter((xhr) => xhr.method === 'PUT')
}

function partOf(xhr: FakeXHR): number {
  return Number(new URL(xhr.url).searchParams.get('partNumber'))
}

/** Pending (not yet answered or aborted) PUTs for a part. */
function pendingPut(n: number): FakeXHR | undefined {
  return puts().find((xhr) => partOf(xhr) === n && xhr.status === 0 && !xhr.aborted && !xhr.failed)
}

function setup(overrides: ApiHandlers = {}, deps: Partial<UploadManagerDeps> = {}) {
  const fetchMock = mockApi(handlers(overrides))
  const makeThumbnail = vi.fn<UploadManagerDeps['makeThumbnail']>(async () => null)
  const manager = new UploadManager({
    retryDelaysMs: [0, 0, 0],
    partRetryDelaysMs: [0, 0],
    presignWindowMs: 5,
    makeThumbnail,
    ...deps,
  })
  const events: UploadEvent[] = []
  manager.onEvent((event) => events.push(event))
  const item = (i = 0) => manager.getSnapshot().items[i]
  return { fetchMock, manager, events, item, makeThumbnail }
}

beforeEach(() => {
  initiateCount = 0
  presignRound = 0
  installFakeXHR()
  setCsrfToken(TEST_CSRF_TOKEN)
})

describe('partRange', () => {
  it('slices whole parts and a shorter last part', () => {
    expect(partRange(1, 10, 25)).toEqual([0, 10])
    expect(partRange(2, 10, 25)).toEqual([10, 20])
    expect(partRange(3, 10, 25)).toEqual([20, 25])
  })
})

describe('multipart upload', () => {
  it('slices, hashes, presigns in batches, PUTs with exactly the presigned headers and completes', async () => {
    const { fetchMock, manager, events, item, makeThumbnail } = setup()
    manager.addFiles([bigFile()])

    await vi.waitFor(() => expect(puts()).toHaveLength(3))
    const [initiate] = requestBodies(fetchMock, 'POST', '/uploads/initiate')
    expect(initiate).toEqual({
      fileName: 'clip.mp4',
      sizeBytes: 25,
      mimeType: 'video/mp4',
      folderId: 'ROOT',
    })
    expect(initiate).not.toHaveProperty('checksumSha256')

    // Presign: every part exactly once, ≤ 20 per call, checksum of that part's slice.
    const presigned = requestBodies(fetchMock, 'POST', '/uploads/up-1/parts/presign') as {
      parts: PresignPartRequest[]
    }[]
    expect(presigned.length).toBeGreaterThanOrEqual(1)
    expect(presigned.length).toBeLessThan(3) // batched, not one call per part
    for (const body of presigned) {
      expect(body.parts.length).toBeGreaterThanOrEqual(1)
      expect(body.parts.length).toBeLessThanOrEqual(20)
    }
    const allParts = presigned.flatMap((body) => body.parts)
    expect(allParts.map((p) => p.partNumber).sort()).toEqual([1, 2, 3])
    for (const part of allParts) {
      expect(part.checksumSha256).toBe(PART_SHA256[part.partNumber - 1])
    }
    const [presignCall] = calls(fetchMock, 'POST', '/uploads/up-1/parts/presign')
    expect(new Headers(presignCall[1]?.headers).get('X-CSRF-Token')).toBe(TEST_CSRF_TOKEN)

    for (const xhr of puts()) {
      const n = partOf(xhr)
      expect(xhr.withCredentials).toBe(false)
      expect(xhr.headers).toEqual({
        'x-amz-checksum-sha256': PART_SHA256[n - 1],
        'x-amz-sdk-checksum-algorithm': 'SHA256',
      })
      expect(xhr.body).toBeInstanceOf(Blob)
      expect(await (xhr.body as Blob).text()).toBe(PART_TEXT[n - 1])
    }

    // Progress = bytes of completed parts + in-flight bytes.
    pendingPut(1)?.progress(5, 10)
    expect(item().progress).toBeCloseTo(5 / 25)
    pendingPut(1)?.respond(200)
    pendingPut(3)?.progress(2, 5)
    await vi.waitFor(() => expect(item().progress).toBeCloseTo(12 / 25))

    pendingPut(2)?.respond(200)
    pendingPut(3)?.respond(204)
    await vi.waitFor(() => expect(item().status).toBe('done'))
    expect(calls(fetchMock, 'POST', '/uploads/up-1/complete')).toHaveLength(1)
    expect(calls(fetchMock, 'POST', '/uploads/up-1/abort')).toHaveLength(0)
    expect(events.map((e) => e.type)).toEqual(['file-completed', 'batch-finished'])
    await vi.waitFor(() => expect(makeThumbnail).toHaveBeenCalledTimes(1))
    expect(makeThumbnail.mock.calls[0][1]).toEqual(fileDto)
  })

  it('retries a part after a network error without failing the upload', async () => {
    const { fetchMock, manager, item } = setup()
    manager.addFiles([bigFile()])
    await vi.waitFor(() => expect(puts()).toHaveLength(3))

    pendingPut(2)?.fail()
    await vi.waitFor(() => expect(puts()).toHaveLength(4))
    expect(item().status).toBe('uploading')
    for (const n of [1, 2, 3]) pendingPut(n)?.respond(200)
    await vi.waitFor(() => expect(item().status).toBe('done'))
    const retried = puts().filter((xhr) => partOf(xhr) === 2)
    expect(retried).toHaveLength(2)
    // Same, still-valid URL: no extra presign for a network error.
    expect(retried[0].url).toBe(retried[1].url)
    expect(calls(fetchMock, 'POST', '/uploads/up-1/complete')).toHaveLength(1)
  })

  it('re-presigns once when S3 answers 403 (expired URL)', async () => {
    const { fetchMock, manager, item } = setup()
    manager.addFiles([bigFile()])
    await vi.waitFor(() => expect(puts()).toHaveLength(3))
    const presignsBefore = calls(fetchMock, 'POST', '/uploads/up-1/parts/presign').length

    pendingPut(1)?.respond(403)
    await vi.waitFor(() => expect(puts()).toHaveLength(4))
    const presigns = requestBodies(fetchMock, 'POST', '/uploads/up-1/parts/presign') as {
      parts: PresignPartRequest[]
    }[]
    expect(presigns).toHaveLength(presignsBefore + 1)
    expect(presigns.at(-1)?.parts).toEqual([{ partNumber: 1, checksumSha256: PART_SHA256[0] }])
    const part1 = puts().filter((xhr) => partOf(xhr) === 1)
    expect(part1[1].url).not.toBe(part1[0].url)

    for (const n of [1, 2, 3]) pendingPut(n)?.respond(200)
    await vi.waitFor(() => expect(item().status).toBe('done'))
  })

  it('cancel aborts every in-flight part and the server upload', async () => {
    const { fetchMock, manager, item, events } = setup()
    manager.addFiles([bigFile()])
    await vi.waitFor(() => expect(puts()).toHaveLength(3))

    manager.cancel(item().id)
    expect(item().status).toBe('canceled')
    expect(puts().every((xhr) => xhr.aborted)).toBe(true)
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/uploads/up-1/abort')).toHaveLength(1))
    expect(calls(fetchMock, 'POST', '/uploads/up-1/complete')).toHaveLength(0)
    await vi.waitFor(() =>
      expect(events.find((e) => e.type === 'batch-finished')).toMatchObject({ canceled: 1 }),
    )
  })

  it('cancel while initiate is in flight still releases the reservation', async () => {
    let respond: (r: Response) => void = () => undefined
    const { fetchMock, manager, item } = setup({
      'POST /uploads/initiate': () =>
        new Promise<Response>((resolve) => {
          respond = resolve
        }),
    })
    manager.addFiles([bigFile()])
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/uploads/initiate')).toHaveLength(1))
    manager.cancel(item().id)
    respond(
      jsonResponse(
        {
          data: {
            uploadId: 'up-1',
            fileId: 'f-1',
            method: 'MULTIPART',
            partSizeBytes: PART_SIZE,
            partCount: 3,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        },
        201,
      ),
    )
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/uploads/up-1/abort')).toHaveLength(1))
    expect(puts()).toHaveLength(0)
  })

  it('keeps the session on failure and Retry resumes, skipping parts already uploaded', async () => {
    const statusBody = {
      uploadId: 'up-1',
      fileId: 'f-1',
      status: 'INITIATED',
      method: 'MULTIPART',
      expectedSizeBytes: 25,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      partSizeBytes: PART_SIZE,
      partCount: 3,
      uploadedParts: [
        { partNumber: 1, sizeBytes: 10 },
        { partNumber: 2, sizeBytes: 10 },
        // Wrong size: must be uploaded again.
        { partNumber: 3, sizeBytes: 4 },
      ],
    }
    const { fetchMock, manager, item } = setup({
      'GET /uploads/up-1/status': () => jsonResponse({ data: statusBody }),
    })
    manager.addFiles([bigFile()])
    await vi.waitFor(() => expect(puts()).toHaveLength(3))
    pendingPut(1)?.respond(200)
    pendingPut(2)?.respond(200)
    // Part 3 fails on every attempt.
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await vi.waitFor(() => expect(pendingPut(3)).toBeDefined())
      pendingPut(3)?.fail()
    }
    await vi.waitFor(() => expect(item().status).toBe('failed'))
    expect(item().retryable).toBe(true)
    // Not aborted: the session stays resumable.
    expect(calls(fetchMock, 'POST', '/uploads/up-1/abort')).toHaveLength(0)
    const putsBefore = puts().length

    manager.retry(item().id)
    await vi.waitFor(() => expect(puts()).toHaveLength(putsBefore + 1))
    expect(calls(fetchMock, 'GET', '/uploads/up-1/status')).toHaveLength(1)
    expect(calls(fetchMock, 'POST', '/uploads/initiate')).toHaveLength(1)
    expect(partOf(puts().at(-1) as FakeXHR)).toBe(3)
    expect(item().progress).toBeCloseTo(20 / 25)

    pendingPut(3)?.respond(200)
    await vi.waitFor(() => expect(item().status).toBe('done'))
    expect(puts()).toHaveLength(putsBefore + 1)
  })

  it('starts over with a new initiate when the old session is no longer active', async () => {
    const { fetchMock, manager, item } = setup({
      'GET /uploads/up-1/status': () =>
        jsonResponse({
          data: {
            uploadId: 'up-1',
            fileId: 'f-1',
            status: 'EXPIRED',
            method: 'MULTIPART',
            expectedSizeBytes: 25,
            expiresAt: new Date().toISOString(),
          },
        }),
      'POST /uploads/up-2/parts/presign': (init) => {
        const { parts } = JSON.parse(String(init?.body)) as { parts: PresignPartRequest[] }
        return jsonResponse({
          data: {
            parts: parts.map((p) => ({
              partNumber: p.partNumber,
              url: partUrl('up-2', p.partNumber, 1),
              headers: { 'x-amz-checksum-sha256': p.checksumSha256 },
            })),
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
          },
        })
      },
      'POST /uploads/up-2/complete': () => jsonResponse({ data: { file: fileDto } }),
    })
    manager.addFiles([bigFile()])
    await vi.waitFor(() => expect(puts()).toHaveLength(3))
    pendingPut(1)?.respond(400) // permanent S3 error
    await vi.waitFor(() => expect(item().status).toBe('failed'))

    manager.retry(item().id)
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/uploads/initiate')).toHaveLength(2))
    await vi.waitFor(() => expect(puts().filter((x) => x.url.includes('up-2'))).toHaveLength(3))
    for (const n of [1, 2, 3]) pendingPut(n)?.respond(200)
    await vi.waitFor(() => expect(item().status).toBe('done'))
  })

  it('on 409 UPLOAD_NOT_RECEIVED re-uploads the missing parts and completes again', async () => {
    let completes = 0
    const { fetchMock, manager, item } = setup({
      'POST /uploads/up-1/complete': () => {
        completes += 1
        return completes === 1
          ? errorResponse(409, 'UPLOAD_NOT_RECEIVED')
          : jsonResponse({ data: { file: fileDto } })
      },
      'GET /uploads/up-1/status': () =>
        jsonResponse({
          data: {
            uploadId: 'up-1',
            fileId: 'f-1',
            status: 'INITIATED',
            method: 'MULTIPART',
            expectedSizeBytes: 25,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            partSizeBytes: PART_SIZE,
            partCount: 3,
            uploadedParts: [
              { partNumber: 1, sizeBytes: 10 },
              { partNumber: 3, sizeBytes: 5 },
            ],
          },
        }),
    })
    manager.addFiles([bigFile()])
    await vi.waitFor(() => expect(puts()).toHaveLength(3))
    for (const n of [1, 2, 3]) pendingPut(n)?.respond(200)

    await vi.waitFor(() => expect(puts()).toHaveLength(4))
    expect(partOf(puts()[3])).toBe(2)
    pendingPut(2)?.respond(200)
    await vi.waitFor(() => expect(item().status).toBe('done'))
    expect(calls(fetchMock, 'POST', '/uploads/up-1/complete')).toHaveLength(2)
  })

  it('treats 422 UPLOAD_VERIFICATION_FAILED as final', async () => {
    const { manager, item } = setup({
      'POST /uploads/up-1/complete': () => errorResponse(422, 'UPLOAD_VERIFICATION_FAILED'),
    })
    manager.addFiles([bigFile()])
    await vi.waitFor(() => expect(puts()).toHaveLength(3))
    for (const n of [1, 2, 3]) pendingPut(n)?.respond(200)
    await vi.waitFor(() => expect(item().status).toBe('failed'))
    expect(item().retryable).toBe(false)
  })

  it('still uses the single POST path below the threshold', async () => {
    const { fetchMock, manager } = setup({
      'POST /uploads/initiate': () =>
        jsonResponse(
          {
            data: {
              uploadId: 'up-1',
              fileId: 'f-1',
              method: 'POST',
              url: 'https://bucket.s3.eu-west-1.amazonaws.com/',
              fields: { key: 'k' },
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            },
          },
          201,
        ),
    })
    manager.addFiles([new File(['small'], 'small.mp4', { type: 'video/mp4' })])
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(1))
    expect(FakeXHR.instances[0].method).toBe('POST')
    const [initiate] = requestBodies(fetchMock, 'POST', '/uploads/initiate')
    expect(initiate).toHaveProperty('checksumSha256')
    expect(calls(fetchMock, 'POST', '/uploads/up-1/parts/presign')).toHaveLength(0)
  })

  it('rejects files above the maximum size before contacting the server', async () => {
    const { fetchMock, manager, item } = setup()
    manager.addFiles([new File(['x'.repeat(1001)], 'huge.mp4', { type: 'video/mp4' })])
    await vi.waitFor(() => expect(item().status).toBe('failed'))
    expect(item().retryable).toBe(false)
    expect(calls(fetchMock, 'POST', '/uploads/initiate')).toHaveLength(0)
  })

  it(`runs at most ${LARGE_FILE_CONCURRENCY} files at once while large files are active`, async () => {
    const { fetchMock, manager } = setup({
      'POST /uploads/initiate': () => new Promise<Response>(() => {}),
    })
    manager.addFiles([bigFile('1.mp4'), bigFile('2.mp4'), bigFile('3.mp4')])
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'POST', '/uploads/initiate')).toHaveLength(LARGE_FILE_CONCURRENCY),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls(fetchMock, 'POST', '/uploads/initiate')).toHaveLength(LARGE_FILE_CONCURRENCY)
  })
})

describe('thumbnails after upload', () => {
  it('a failing thumbnail never fails the upload', async () => {
    const makeThumbnail = vi.fn(async () => {
      throw new Error('decode failed')
    })
    const { manager, item, events } = setup({}, { makeThumbnail })
    manager.addFiles([bigFile()])
    await vi.waitFor(() => expect(puts()).toHaveLength(3))
    for (const n of [1, 2, 3]) pendingPut(n)?.respond(200)
    await vi.waitFor(() => expect(makeThumbnail).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(item().status).toBe('done')
    expect(events.some((e) => e.type === 'file-failed')).toBe(false)
  })

  it('emits thumbnail-ready with the updated file', async () => {
    const updated = { ...fileDto, hasThumbnail: true }
    const { manager, events } = setup({}, { makeThumbnail: vi.fn(async () => updated) })
    manager.addFiles([bigFile()])
    await vi.waitFor(() => expect(puts()).toHaveLength(3))
    for (const n of [1, 2, 3]) pendingPut(n)?.respond(200)
    await vi.waitFor(() =>
      expect(events.find((e) => e.type === 'thumbnail-ready')).toEqual({
        type: 'thumbnail-ready',
        file: updated,
      }),
    )
  })
})
