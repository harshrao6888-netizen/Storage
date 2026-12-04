import { sha256Base64 } from '@/features/uploads/checksum'
import { fileExtension } from '@/features/uploads/policy'
import { postToS3, UploadCanceledError } from '@/features/uploads/s3-upload'
import { completeThumbnail, requestThumbnailUpload } from '@/services/files'
import type { FileDto } from '@/types/api'
import { revokeObjectUrl, trackObjectUrl } from '@/utils/objectUrls'

/** Longest edge of a generated thumbnail, in CSS pixels. */
export const THUMBNAIL_MAX_EDGE = 480
/** Server limit for thumbnail uploads. */
export const THUMBNAIL_MAX_BYTES = 512 * 1024
export const THUMBNAIL_TIMEOUT_MS = 15_000
export const THUMBNAIL_TYPE = 'image/webp'

/** Encoding attempts, best first. Later ones trade quality/size to fit the byte limit. */
const ENCODE_ATTEMPTS: readonly { maxEdge: number; quality: number }[] = [
  { maxEdge: THUMBNAIL_MAX_EDGE, quality: 0.8 },
  { maxEdge: THUMBNAIL_MAX_EDGE, quality: 0.6 },
  { maxEdge: 320, quality: 0.6 },
  { maxEdge: 240, quality: 0.5 },
]

const UNSUPPORTED_IMAGE_TYPES = new Set(['image/heic', 'image/heif', 'image/svg+xml'])
const UNSUPPORTED_IMAGE_EXTENSIONS = new Set(['heic', 'heif', 'svg'])

export type ThumbnailKind = 'image' | 'video'

export interface GeneratedThumbnail {
  /** Re-encoded WebP: canvas drawing drops all metadata (EXIF, GPS). */
  blob: Blob
  /** Dimensions of the original. */
  width?: number
  height?: number
  durationSec?: number
}

/** Which pipeline (if any) can make a thumbnail for this upload. */
export function thumbnailKind(
  file: { name: string; type: string },
  category: FileDto['category'],
): ThumbnailKind | null {
  const type = file.type.toLowerCase()
  const ext = fileExtension(file.name)
  if (category === 'photo') {
    if (UNSUPPORTED_IMAGE_TYPES.has(type) || UNSUPPORTED_IMAGE_EXTENSIONS.has(ext)) return null
    return 'image'
  }
  if (category === 'video') return 'video'
  return null
}

/** Cleanups that run exactly once, even when registered after the scope closed (timeouts). */
class Scope {
  private readonly cleanups: (() => void)[] = []
  private closed = false

  add(cleanup: () => void): void {
    if (this.closed) safely(cleanup)
    else this.cleanups.push(cleanup)
  }

  close(): void {
    this.closed = true
    for (const cleanup of this.cleanups.splice(0).reverse()) safely(cleanup)
  }
}

function safely(fn: () => void): void {
  try {
    fn()
  } catch {
    // Cleanup must never throw.
  }
}

interface FrameSource {
  source: CanvasImageSource
  width: number
  height: number
  durationSec?: number
}

function objectUrlFor(file: Blob, scope: Scope): string {
  if (typeof URL.createObjectURL !== 'function') throw new Error('Object URLs unavailable')
  const url = trackObjectUrl(URL.createObjectURL(file))
  scope.add(() => revokeObjectUrl(url))
  return url
}

function waitFor(target: EventTarget, success: string, failure = 'error'): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      target.removeEventListener(success, done)
      target.removeEventListener(failure, fail)
      resolve()
    }
    const fail = () => {
      target.removeEventListener(success, done)
      target.removeEventListener(failure, fail)
      reject(new Error(`Media ${failure}`))
    }
    target.addEventListener(success, done, { once: true })
    target.addEventListener(failure, fail, { once: true })
  })
}

async function loadImage(file: Blob, scope: Scope): Promise<FrameSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      scope.add(() => bitmap.close())
      return { source: bitmap, width: bitmap.width, height: bitmap.height }
    } catch {
      // Fall back to an <img> element below.
    }
  }
  const img = new Image()
  img.decoding = 'async'
  const loaded = waitFor(img, 'load')
  img.src = objectUrlFor(file, scope)
  scope.add(() => img.removeAttribute('src'))
  await loaded
  return { source: img, width: img.naturalWidth, height: img.naturalHeight }
}

async function loadVideoFrame(file: Blob, scope: Scope): Promise<FrameSource> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'metadata'
  const metadata = waitFor(video, 'loadedmetadata')
  video.src = objectUrlFor(file, scope)
  scope.add(() => {
    video.removeAttribute('src')
    video.load()
  })
  await metadata

  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
  const seekTo = Math.min(1, duration * 0.1)
  if (seekTo > 0) {
    const seeked = waitFor(video, 'seeked')
    video.currentTime = seekTo
    await seeked
  } else if (video.readyState < 2) {
    await waitFor(video, 'loadeddata')
  }
  return {
    source: video,
    width: video.videoWidth,
    height: video.videoHeight,
    durationSec: duration > 0 ? Math.round(duration) : undefined,
  }
}

export function scaleToFit(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

async function encode(frame: FrameSource, maxEdge: number, quality: number): Promise<Blob | null> {
  const size = scaleToFit(frame.width, frame.height, maxEdge)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  try {
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(frame.source, 0, 0, size.width, size.height)
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, THUMBNAIL_TYPE, quality),
    )
  } finally {
    // Release the backing store early.
    canvas.width = 0
    canvas.height = 0
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Thumbnail timed out')), ms)
    const onAbort = () => reject(new UploadCanceledError())
    if (signal?.aborted) onAbort()
    signal?.addEventListener('abort', onAbort, { once: true })
    promise.then(resolve, reject).finally(() => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    })
  })
}

/**
 * Draw a frame of an image or video onto a canvas and re-encode it as a small
 * WebP. Resolves null when the browser can't decode the file or can't encode
 * WebP within the size limit. Never returns the original bytes.
 */
export async function generateThumbnail(
  file: Blob,
  kind: ThumbnailKind,
  { timeoutMs = THUMBNAIL_TIMEOUT_MS, signal }: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<GeneratedThumbnail | null> {
  const scope = new Scope()
  const work = async (): Promise<GeneratedThumbnail | null> => {
    const frame =
      kind === 'image' ? await loadImage(file, scope) : await loadVideoFrame(file, scope)
    if (!(frame.width > 0 && frame.height > 0)) return null
    for (const attempt of ENCODE_ATTEMPTS) {
      if (signal?.aborted) return null
      const blob = await encode(frame, attempt.maxEdge, attempt.quality)
      // No WebP encoder: the browser silently falls back to PNG. Give up.
      if (!blob || blob.type !== THUMBNAIL_TYPE) return null
      if (blob.size > 0 && blob.size <= THUMBNAIL_MAX_BYTES) {
        return {
          blob,
          width: frame.width,
          height: frame.height,
          durationSec: frame.durationSec,
        }
      }
    }
    return null
  }
  try {
    return await withTimeout(work(), timeoutMs, signal)
  } catch {
    return null
  } finally {
    scope.close()
  }
}

/** Upload a generated thumbnail through the presigned-POST flow and mark it complete. */
export async function uploadThumbnail(
  fileId: string,
  thumbnail: GeneratedThumbnail,
  signal?: AbortSignal,
): Promise<FileDto> {
  const checksumSha256 = await sha256Base64(thumbnail.blob)
  const { url, fields } = await requestThumbnailUpload(
    fileId,
    {
      sizeBytes: thumbnail.blob.size,
      checksumSha256,
      width: thumbnail.width,
      height: thumbnail.height,
      durationSec: thumbnail.durationSec,
    },
    signal,
  )
  if (signal?.aborted) throw new UploadCanceledError()
  const body = new File([thumbnail.blob], 'thumbnail.webp', { type: THUMBNAIL_TYPE })
  const transfer = postToS3(url, fields, body, () => undefined)
  const abort = () => transfer.abort()
  signal?.addEventListener('abort', abort, { once: true })
  try {
    await transfer.promise
  } finally {
    signal?.removeEventListener('abort', abort)
  }
  return completeThumbnail(fileId, signal)
}

/**
 * Best effort: generate and upload a thumbnail for a freshly uploaded file.
 * Resolves the updated file, or null when skipped or anything failed.
 */
export async function createAndUploadThumbnail(
  file: File,
  dto: FileDto,
  signal?: AbortSignal,
): Promise<FileDto | null> {
  const kind = thumbnailKind(file, dto.category)
  if (!kind || dto.hasThumbnail) return null
  try {
    const thumbnail = await generateThumbnail(file, kind, { signal })
    if (!thumbnail || signal?.aborted) return null
    return await uploadThumbnail(dto.id, thumbnail, signal)
  } catch {
    return null
  }
}
