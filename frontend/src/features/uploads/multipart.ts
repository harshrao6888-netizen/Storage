import { S3UploadError, UploadCanceledError, type S3Upload } from '@/features/uploads/s3-upload'
import type { putPartToS3 } from '@/features/uploads/s3-upload'
import type { presignParts } from '@/services/uploads'
import type { PresignPartRequest } from '@/types/api'

/** Parts of one file transferred at the same time. */
export const PART_CONCURRENCY = 4
/** Attempts per part for network errors, 5xx and timeouts. */
export const PART_ATTEMPTS = 3
/** Backoff before the 2nd and 3rd attempt of a part. */
export const PART_RETRY_DELAYS_MS = [1000, 3000]
/** Server limit for one presign call. */
export const MAX_PRESIGN_BATCH = 20
/** How long presign requests from different workers are collected into one call. */
export const PRESIGN_BATCH_WINDOW_MS = 15
/** Re-presign when a URL is this close to expiring. */
const PRESIGN_EXPIRY_MARGIN_MS = 30_000

export interface MultipartSession {
  uploadId: string
  partSizeBytes: number
  partCount: number
}

export interface MultipartDeps {
  /** Base64 SHA-256 of one part's bytes (only that part is read into memory). */
  hashPart: (blob: Blob) => Promise<string>
  presign: typeof presignParts
  putPart: typeof putPartToS3
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
  partRetryDelaysMs: readonly number[]
  presignWindowMs: number
}

/** Byte range `[start, end)` of 1-based part `partNumber`. */
export function partRange(
  partNumber: number,
  partSizeBytes: number,
  fileSize: number,
): [start: number, end: number] {
  const start = (partNumber - 1) * partSizeBytes
  return [start, Math.min(partNumber * partSizeBytes, fileSize)]
}

export function partSize(partNumber: number, partSizeBytes: number, fileSize: number): number {
  const [start, end] = partRange(partNumber, partSizeBytes, fileSize)
  return Math.max(end - start, 0)
}

interface PresignedUrl {
  url: string
  headers: Record<string, string>
  expiresAtMs: number
}

interface PendingPresign {
  part: PresignPartRequest
  resolve: (value: PresignedUrl) => void
  reject: (error: unknown) => void
}

/**
 * Collects presign requests made by concurrent part workers within a short
 * window and sends them as one call (at most 20 parts). URLs are requested
 * just in time — only for parts whose bytes have already been hashed.
 */
class PresignBatcher {
  private pending: PendingPresign[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly uploadId: string
  private readonly deps: MultipartDeps
  private readonly signal: AbortSignal

  constructor(uploadId: string, deps: MultipartDeps, signal: AbortSignal) {
    this.uploadId = uploadId
    this.deps = deps
    this.signal = signal
    signal.addEventListener('abort', () => this.rejectAll(new UploadCanceledError()), {
      once: true,
    })
  }

  request(part: PresignPartRequest): Promise<PresignedUrl> {
    if (this.signal.aborted) return Promise.reject(new UploadCanceledError())
    return new Promise((resolve, reject) => {
      this.pending.push({ part, resolve, reject })
      if (this.pending.length >= MAX_PRESIGN_BATCH) this.flush()
      else this.timer ??= setTimeout(() => this.flush(), this.deps.presignWindowMs)
    })
  }

  private flush(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    const batch = this.pending.splice(0, MAX_PRESIGN_BATCH)
    if (this.pending.length > 0) this.timer = setTimeout(() => this.flush(), 0)
    if (batch.length === 0) return
    this.deps
      .presign(
        this.uploadId,
        batch.map((entry) => entry.part),
        this.signal,
      )
      .then((response) => {
        const expiresAtMs = Date.parse(response.expiresAt)
        const byNumber = new Map(response.parts.map((part) => [part.partNumber, part]))
        for (const entry of batch) {
          const signed = byNumber.get(entry.part.partNumber)
          if (signed) {
            entry.resolve({
              url: signed.url,
              headers: signed.headers ?? {},
              expiresAtMs: Number.isNaN(expiresAtMs) ? Infinity : expiresAtMs,
            })
          } else {
            entry.reject(new S3UploadError())
          }
        }
      })
      .catch((error: unknown) => {
        for (const entry of batch) entry.reject(error)
      })
  }

  private rejectAll(error: unknown): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    for (const entry of this.pending.splice(0)) entry.reject(error)
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500
}

export interface UploadPartsOptions {
  file: Blob
  session: MultipartSession
  /** Parts still to transfer (1-based). */
  partNumbers: readonly number[]
  deps: MultipartDeps
  signal: AbortSignal
  /** Bytes transferred so far for the parts in `partNumbers` (completed + in flight). */
  onProgress: (loadedBytes: number) => void
}

/**
 * Transfer the given parts with bounded concurrency. Each part is hashed from
 * its own slice, presigned just in time, PUT with exactly the presigned
 * headers and retried on transient failures. The first permanent failure
 * aborts all other in-flight parts and rejects.
 */
export async function uploadParts({
  file,
  session,
  partNumbers,
  deps,
  signal,
  onProgress,
}: UploadPartsOptions): Promise<void> {
  if (partNumbers.length === 0) return
  const inner = new AbortController()
  const onOuterAbort = () => inner.abort()
  if (signal.aborted) inner.abort()
  else signal.addEventListener('abort', onOuterAbort, { once: true })

  const active = new Set<S3Upload>()
  inner.signal.addEventListener('abort', () => {
    for (const handle of active) handle.abort()
    active.clear()
  })

  const batcher = new PresignBatcher(session.uploadId, deps, inner.signal)
  const loaded = new Map<number, number>()
  const report = () => {
    let total = 0
    for (const bytes of loaded.values()) total += bytes
    onProgress(total)
  }
  const setLoaded = (partNumber: number, bytes: number) => {
    loaded.set(partNumber, bytes)
    report()
  }
  const throwIfAborted = () => {
    if (inner.signal.aborted) throw new UploadCanceledError()
  }

  const uploadOne = async (partNumber: number) => {
    const [start, end] = partRange(partNumber, session.partSizeBytes, file.size)
    const blob = file.slice(start, end)
    const checksumSha256 = await deps.hashPart(blob)
    throwIfAborted()
    const part = { partNumber, checksumSha256 }

    let presigned = await batcher.request(part)
    let failures = 0
    let represigned = false
    for (;;) {
      throwIfAborted()
      if (Date.now() >= presigned.expiresAtMs - PRESIGN_EXPIRY_MARGIN_MS) {
        presigned = await batcher.request(part)
        throwIfAborted()
      }
      const handle = deps.putPart(presigned.url, presigned.headers, blob, (bytes) => {
        if (!inner.signal.aborted) setLoaded(partNumber, bytes)
      })
      active.add(handle)
      try {
        await handle.promise
        setLoaded(partNumber, blob.size)
        return
      } catch (error) {
        setLoaded(partNumber, 0)
        if (inner.signal.aborted || error instanceof UploadCanceledError) {
          throw new UploadCanceledError()
        }
        const status = error instanceof S3UploadError ? error.status : -1
        if (status === 403 && !represigned) {
          // Most likely an expired URL: ask for a fresh one, once.
          represigned = true
          presigned = await batcher.request(part)
          continue
        }
        failures += 1
        if (!isRetryableStatus(status) || failures >= PART_ATTEMPTS) throw error
        await deps.sleep(deps.partRetryDelaysMs[failures - 1] ?? 0, inner.signal)
      } finally {
        active.delete(handle)
      }
    }
  }

  const queue = [...partNumbers]
  let firstError: unknown = null
  const worker = async () => {
    while (queue.length > 0 && !inner.signal.aborted) {
      const partNumber = queue.shift() as number
      try {
        await uploadOne(partNumber)
      } catch (error) {
        if (firstError === null) firstError = error
        inner.abort()
        return
      }
    }
  }

  try {
    await Promise.all(
      Array.from({ length: Math.min(PART_CONCURRENCY, partNumbers.length) }, worker),
    )
  } finally {
    signal.removeEventListener('abort', onOuterAbort)
  }
  if (signal.aborted) throw new UploadCanceledError()
  if (firstError !== null) throw firstError
}
