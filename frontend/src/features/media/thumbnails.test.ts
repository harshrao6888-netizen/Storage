import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createAndUploadThumbnail,
  generateThumbnail,
  scaleToFit,
  THUMBNAIL_MAX_BYTES,
  thumbnailKind,
} from '@/features/media/thumbnails'
import { setCsrfToken } from '@/services/api'
import { errorResponse, jsonResponse, mockApi, TEST_CSRF_TOKEN } from '@/test/api-mock'
import { FakeXHR, installFakeXHR } from '@/test/fake-xhr'
import { makeFile, requestBodies } from '@/test/fixtures'
import { trackedObjectUrlCount } from '@/utils/objectUrls'

/** Synthetic bytes standing in for a photo — never real media. */
const ORIGINAL = new File(['synthetic-original-bytes'], 'p.jpg', { type: 'image/jpeg' })

let drawImage: ReturnType<typeof vi.fn>
let encoded: { type: string; size: number }[]
let toBlobQueue: ((type: string, quality: number) => Blob | null)[]

function webp(size: number): Blob {
  return new Blob([new Uint8Array(size)], { type: 'image/webp' })
}

beforeEach(() => {
  setCsrfToken(TEST_CSRF_TOKEN)
  drawImage = vi.fn()
  encoded = []
  toBlobQueue = []
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ({ drawImage }) as unknown as CanvasRenderingContext2D,
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function toBlob(
    callback: BlobCallback,
    type?: string,
    quality?: number,
  ) {
    const next = toBlobQueue.shift()
    const blob = next ? next(type ?? '', quality ?? 1) : webp(2048)
    if (blob) encoded.push({ type: blob.type, size: blob.size })
    callback(blob)
  })
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ width: 4000, height: 3000, close: vi.fn() })),
  )
})

afterEach(() => {
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
})

describe('thumbnailKind', () => {
  it('skips HEIC/HEIF and non-media quietly', () => {
    expect(thumbnailKind({ name: 'a.jpg', type: 'image/jpeg' }, 'photo')).toBe('image')
    expect(thumbnailKind({ name: 'a.heic', type: '' }, 'photo')).toBeNull()
    expect(thumbnailKind({ name: 'a.HEIF', type: 'image/heif' }, 'photo')).toBeNull()
    expect(thumbnailKind({ name: 'a.mp4', type: 'video/mp4' }, 'video')).toBe('video')
    expect(thumbnailKind({ name: 'a.pdf', type: 'application/pdf' }, 'document')).toBeNull()
  })
})

describe('scaleToFit', () => {
  it('limits the longest edge and never upscales', () => {
    expect(scaleToFit(4000, 3000, 480)).toEqual({ width: 480, height: 360 })
    expect(scaleToFit(1080, 1920, 480)).toEqual({ width: 270, height: 480 })
    expect(scaleToFit(100, 50, 480)).toEqual({ width: 100, height: 50 })
  })
})

describe('generateThumbnail', () => {
  it('draws a scaled frame and re-encodes it as WebP', async () => {
    const thumb = await generateThumbnail(ORIGINAL, 'image')
    expect(thumb).not.toBeNull()
    expect(thumb?.blob.type).toBe('image/webp')
    expect(thumb?.width).toBe(4000)
    expect(thumb?.height).toBe(3000)
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 480, 360)
    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledWith(
      expect.any(Function),
      'image/webp',
      0.8,
    )
  })

  it('retries at a lower quality/size when the result is too large', async () => {
    toBlobQueue.push(
      () => webp(THUMBNAIL_MAX_BYTES + 1),
      () => webp(1000),
    )
    const thumb = await generateThumbnail(ORIGINAL, 'image')
    expect(thumb?.blob.size).toBe(1000)
    expect(encoded).toHaveLength(2)
  })

  it('gives up when the browser cannot encode WebP', async () => {
    toBlobQueue.push(() => new Blob(['png'], { type: 'image/png' }))
    expect(await generateThumbnail(ORIGINAL, 'image')).toBeNull()
  })

  it('gives up when every attempt is too large', async () => {
    for (let i = 0; i < 4; i += 1) toBlobQueue.push(() => webp(THUMBNAIL_MAX_BYTES + 1))
    expect(await generateThumbnail(ORIGINAL, 'image')).toBeNull()
  })

  it('returns null when decoding fails or hangs (timeout), and revokes object URLs', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('decode')
      }),
    )
    const revoke = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:synthetic'),
    })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
    // jsdom never loads the <img>: the timeout must end the attempt.
    const thumb = await generateThumbnail(ORIGINAL, 'image', { timeoutMs: 30 })
    expect(thumb).toBeNull()
    expect(revoke).toHaveBeenCalledWith('blob:synthetic')
    expect(trackedObjectUrlCount()).toBe(0)
  })

  it('captures a video frame at min(1s, 10%) and reports duration and size', async () => {
    const revoke = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:video'),
    })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
    const createElement = document.createElement.bind(document)
    let seekedTo = -1
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const element = createElement(tag)
      if (tag !== 'video') return element
      const video = element as HTMLVideoElement
      Object.defineProperties(video, {
        duration: { value: 5.4 },
        videoWidth: { value: 1920 },
        videoHeight: { value: 1080 },
        readyState: { value: 1 },
        load: { value: vi.fn() },
        currentTime: {
          get: () => seekedTo,
          set: (t: number) => {
            seekedTo = t
            setTimeout(() => video.dispatchEvent(new Event('seeked')), 0)
          },
        },
      })
      setTimeout(() => video.dispatchEvent(new Event('loadedmetadata')), 0)
      return video
    })

    const thumb = await generateThumbnail(new Blob(['v'], { type: 'video/mp4' }), 'video')
    expect(seekedTo).toBeCloseTo(0.54)
    expect(thumb).toMatchObject({ width: 1920, height: 1080, durationSec: 5 })
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 480, 270)
    expect(revoke).toHaveBeenCalledWith('blob:video')
  })
})

describe('createAndUploadThumbnail', () => {
  const dto = makeFile('f-1')

  it('uploads the WebP (not the original) through the thumbnail endpoints', async () => {
    installFakeXHR()
    const updated = { ...dto, hasThumbnail: true }
    const fetchMock = mockApi({
      'POST /files/f-1/thumbnail': () =>
        jsonResponse({
          data: {
            url: 'https://bucket.s3.eu-west-1.amazonaws.com/',
            fields: { key: 'thumbs/f-1', 'Content-Type': 'image/webp' },
          },
        }),
      'POST /files/f-1/thumbnail/complete': () => jsonResponse({ data: updated }),
    })
    const pending = createAndUploadThumbnail(ORIGINAL, dto)
    await vi.waitFor(() => expect(FakeXHR.instances).toHaveLength(1))
    const xhr = FakeXHR.instances[0]
    expect(xhr.withCredentials).toBe(false)
    const form = xhr.body as FormData
    const uploaded = form.get('file') as File
    expect(uploaded.type).toBe('image/webp')
    expect(uploaded.name).toBe('thumbnail.webp')
    expect(await uploaded.text()).not.toContain('synthetic-original-bytes')
    expect([...form.keys()]).toEqual(['key', 'Content-Type', 'file'])
    xhr.respond(204)

    expect(await pending).toEqual(updated)
    const [body] = requestBodies(fetchMock, 'POST', '/files/f-1/thumbnail') as Record<
      string,
      unknown
    >[]
    expect(body).toEqual({
      sizeBytes: 2048,
      checksumSha256: expect.stringMatching(/^[A-Za-z0-9+/]{43}=$/),
      width: 4000,
      height: 3000,
    })
    expect(requestBodies(fetchMock, 'POST', '/files/f-1/thumbnail/complete')).toHaveLength(1)
  })

  it('resolves null (never throws) when the server rejects the thumbnail', async () => {
    mockApi({ 'POST /files/f-1/thumbnail': () => errorResponse(422, 'VALIDATION_FAILED') })
    await expect(createAndUploadThumbnail(ORIGINAL, dto)).resolves.toBeNull()
  })

  it('skips unsupported photos without any request', async () => {
    const fetchMock = mockApi({})
    const heic = new File(['x'], 'p.heic', { type: 'image/heic' })
    await expect(createAndUploadThumbnail(heic, dto)).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
