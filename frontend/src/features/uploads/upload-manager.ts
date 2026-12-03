import { toFriendlyError } from '@/features/uploads/errors'
import { sha256Base64 } from '@/features/uploads/checksum'
import { validateFile } from '@/features/uploads/policy'
import { postToS3, UploadCanceledError, type S3Upload } from '@/features/uploads/s3-upload'
import { ApiError } from '@/services/api'
import { abortUpload, completeUpload, getUploadPolicy, initiateUpload } from '@/services/uploads'
import type { FileDto, UploadPolicy } from '@/types/api'

/** Maximum number of files processed at the same time. */
export const UPLOAD_CONCURRENCY = 3

/** Backoff before each retry of `complete` answering 409 UPLOAD_NOT_RECEIVED. */
export const COMPLETE_RETRY_DELAYS_MS = [500, 1000, 2000]

export type UploadStatus =
  'queued' | 'hashing' | 'uploading' | 'verifying' | 'done' | 'failed' | 'canceled'

export interface UploadItem {
  id: string
  file: File
  name: string
  size: number
  status: UploadStatus
  /** 0..1 */
  progress: number
  error?: string
  /** False when retrying cannot help (e.g. unsupported type). */
  retryable: boolean
  /** Destination folder: 'ROOT' or a folder uuid. */
  folderId: string
}

export interface UploadState {
  items: readonly UploadItem[]
  panelOpen: boolean
}

export type UploadEvent =
  | { type: 'file-completed'; item: UploadItem; file: FileDto }
  | { type: 'file-failed'; item: UploadItem }
  /** Server-side state may have changed (reservation released). */
  | { type: 'upload-released' }
  | { type: 'batch-finished'; completed: number; failed: number; canceled: number }

export const ACTIVE_STATUSES: ReadonlySet<UploadStatus> = new Set([
  'queued',
  'hashing',
  'uploading',
  'verifying',
])
const FINISHED_STATUSES: ReadonlySet<UploadStatus> = new Set(['done', 'failed', 'canceled'])

export function isActive(item: UploadItem): boolean {
  return ACTIVE_STATUSES.has(item.status)
}

export function isRetryable(item: UploadItem): boolean {
  return item.retryable && (item.status === 'failed' || item.status === 'canceled')
}

export function isCancelable(item: UploadItem): boolean {
  return item.status === 'queued' || item.status === 'hashing' || item.status === 'uploading'
}

export interface UploadManagerDeps {
  getPolicy: (signal?: AbortSignal) => Promise<UploadPolicy>
  hash: (file: File) => Promise<string>
  initiate: typeof initiateUpload
  complete: typeof completeUpload
  abort: typeof abortUpload
  sendToS3: typeof postToS3
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
  retryDelaysMs: readonly number[]
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new UploadCanceledError())
      return
    }
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(new UploadCanceledError())
      },
      { once: true },
    )
  })
}

const defaultDeps: UploadManagerDeps = {
  getPolicy: getUploadPolicy,
  hash: sha256Base64,
  initiate: initiateUpload,
  complete: completeUpload,
  abort: abortUpload,
  sendToS3: postToS3,
  sleep: abortableSleep,
  retryDelaysMs: COMPLETE_RETRY_DELAYS_MS,
}

/** Per-attempt bookkeeping, kept out of the public snapshot. */
interface Run {
  canceled: boolean
  controller: AbortController
  uploadId?: string
  s3?: S3Upload
}

class PreValidationError extends Error {}

let idCounter = 0
function nextId(): string {
  idCounter += 1
  return `upload-${Date.now().toString(36)}-${idCounter}`
}

/**
 * In-memory upload queue. Nothing is ever persisted: files, presigned URLs and
 * progress live only in this object and are dropped on sign-out.
 */
export class UploadManager {
  private state: UploadState = { items: [], panelOpen: false }
  private readonly listeners = new Set<() => void>()
  private readonly eventListeners = new Set<(event: UploadEvent) => void>()
  private readonly runs = new Map<string, Run>()
  private readonly deps: UploadManagerDeps
  private policyPromise: Promise<UploadPolicy> | null = null
  private batch = { completed: 0, failed: 0, canceled: 0 }

  constructor(deps: Partial<UploadManagerDeps> = {}) {
    this.deps = { ...defaultDeps, ...deps }
  }

  // ---- external store API -------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): UploadState => this.state

  onEvent(listener: (event: UploadEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => {
      this.eventListeners.delete(listener)
    }
  }

  setPanelOpen(open: boolean): void {
    if (this.state.panelOpen === open) return
    this.setState({ ...this.state, panelOpen: open })
  }

  // ---- commands -----------------------------------------------------------

  addFiles(files: Iterable<File>, folderId = 'ROOT'): void {
    const added: UploadItem[] = []
    for (const file of files) {
      added.push({
        id: nextId(),
        file,
        name: file.name,
        size: file.size,
        status: 'queued',
        progress: 0,
        retryable: true,
        folderId,
      })
    }
    if (added.length === 0) return
    this.setState({ items: [...this.state.items, ...added], panelOpen: true })
    this.pump()
  }

  cancel(id: string): void {
    const item = this.find(id)
    if (!item || !isCancelable(item)) return
    const run = this.runs.get(id)
    if (run) {
      run.canceled = true
      run.s3?.abort()
      run.controller.abort()
      if (run.uploadId) this.releaseServerUpload(run.uploadId)
    }
    this.batch.canceled += 1
    this.update(id, { status: 'canceled', error: undefined })
    if (!run) this.settle()
  }

  retry(id: string): void {
    const item = this.find(id)
    if (!item || !isRetryable(item)) return
    this.update(id, { status: 'queued', progress: 0, error: undefined })
    this.pump()
  }

  clearFinished(): void {
    const items = this.state.items.filter((item) => !FINISHED_STATUSES.has(item.status))
    this.setState({ items, panelOpen: items.length > 0 && this.state.panelOpen })
  }

  /**
   * Abort every in-flight transfer and drop the queue. Used on sign-out /
   * session end, so it does not call the API (the session is already gone;
   * the server expires abandoned uploads).
   */
  cancelAll(): void {
    for (const run of this.runs.values()) {
      run.canceled = true
      run.s3?.abort()
      run.controller.abort()
    }
    this.runs.clear()
    this.policyPromise = null
    this.batch = { completed: 0, failed: 0, canceled: 0 }
    this.setState({ items: [], panelOpen: false })
  }

  // ---- internals ----------------------------------------------------------

  private setState(next: UploadState): void {
    this.state = next
    for (const listener of [...this.listeners]) listener()
  }

  private emit(event: UploadEvent): void {
    for (const listener of [...this.eventListeners]) {
      try {
        listener(event)
      } catch {
        // A failing listener must not break the queue.
      }
    }
  }

  private find(id: string): UploadItem | undefined {
    return this.state.items.find((item) => item.id === id)
  }

  private update(id: string, patch: Partial<UploadItem>): void {
    let changed = false
    const items = this.state.items.map((item) => {
      if (item.id !== id) return item
      changed = true
      return { ...item, ...patch }
    })
    if (changed) this.setState({ ...this.state, items })
  }

  /** Shared by all runs, so it is deliberately not tied to one run's signal. */
  private loadPolicy(): Promise<UploadPolicy> {
    if (!this.policyPromise) {
      const promise = this.deps.getPolicy()
      this.policyPromise = promise
      promise.catch(() => {
        if (this.policyPromise === promise) this.policyPromise = null
      })
    }
    return this.policyPromise
  }

  private pump(): void {
    for (const item of this.state.items) {
      if (this.runs.size >= UPLOAD_CONCURRENCY) return
      if (item.status === 'queued' && !this.runs.has(item.id)) {
        void this.run(item.id)
      }
    }
  }

  private releaseServerUpload(uploadId: string): void {
    this.deps
      .abort(uploadId)
      .catch(() => {
        // Best effort: the server expires abandoned uploads.
      })
      .finally(() => this.emit({ type: 'upload-released' }))
  }

  private async run(id: string): Promise<void> {
    const run: Run = { canceled: false, controller: new AbortController() }
    this.runs.set(id, run)
    const { signal } = run.controller
    const guard = () => {
      if (run.canceled) throw new UploadCanceledError()
    }
    let stage: 'prepare' | 'transfer' | 'complete' = 'prepare'

    try {
      this.update(id, { status: 'hashing', progress: 0, error: undefined })
      const item = this.find(id)
      if (!item) throw new UploadCanceledError()
      const { file } = item

      const policy = await this.loadPolicy()
      guard()
      const invalid = validateFile(file, policy)
      if (invalid) throw new PreValidationError(invalid)

      const checksumSha256 = await this.deps.hash(file)
      guard()

      this.update(id, { status: 'uploading', progress: 0 })
      // Deliberately NOT tied to the cancel signal: if the user cancels while this short request
      // is in flight, we still need its uploadId to release the server-side quota reservation
      // (handled just below). Aborting it would orphan the reservation until it expires.
      const init = await this.deps.initiate({
        fileName: file.name,
        sizeBytes: file.size,
        mimeType: file.type,
        checksumSha256,
        folderId: item.folderId,
      })
      run.uploadId = init.uploadId
      if (run.canceled) {
        // Canceled while initiate was in flight: release the reservation.
        this.releaseServerUpload(init.uploadId)
        throw new UploadCanceledError()
      }

      stage = 'transfer'
      run.s3 = this.deps.sendToS3(init.url, init.fields, file, (fraction) => {
        if (!run.canceled) this.update(id, { progress: fraction })
      })
      await run.s3.promise
      run.s3 = undefined
      guard()

      stage = 'complete'
      this.update(id, { status: 'verifying', progress: 1 })
      const dto = await this.completeWithRetry(init.uploadId, signal)
      guard()

      this.batch.completed += 1
      this.update(id, { status: 'done', progress: 1 })
      const done = this.find(id)
      if (done) this.emit({ type: 'file-completed', item: done, file: dto })
    } catch (error) {
      if (run.canceled) return
      const { message, retryable } =
        error instanceof PreValidationError
          ? { message: error.message, retryable: false }
          : toFriendlyError(error)
      if (stage === 'transfer' && run.uploadId) this.releaseServerUpload(run.uploadId)
      this.batch.failed += 1
      this.update(id, { status: 'failed', error: message, retryable })
      const failed = this.find(id)
      if (failed) this.emit({ type: 'file-failed', item: failed })
    } finally {
      if (this.runs.get(id) === run) this.runs.delete(id)
      // After cancelAll() the item is gone and the queue must stay idle.
      if (this.find(id)) {
        this.pump()
        this.settle()
      }
    }
  }

  private async completeWithRetry(uploadId: string, signal: AbortSignal): Promise<FileDto> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.deps.complete(uploadId, signal)
      } catch (error) {
        const notReceived =
          error instanceof ApiError && error.status === 409 && error.code === 'UPLOAD_NOT_RECEIVED'
        const delay = this.deps.retryDelaysMs[attempt]
        if (!notReceived || delay === undefined) throw error
        await this.deps.sleep(delay, signal)
      }
    }
  }

  /** Emit a batch summary once nothing is queued or running. */
  private settle(): void {
    if (this.state.items.some(isActive)) return
    const { completed, failed, canceled } = this.batch
    this.batch = { completed: 0, failed: 0, canceled: 0 }
    if (completed + failed + canceled === 0) return
    this.emit({ type: 'batch-finished', completed, failed, canceled })
  }
}

export const uploadManager = new UploadManager()

/** Abort all in-flight uploads and clear the queue (sign-out / session end). */
export function cancelAllUploads(): void {
  uploadManager.cancelAll()
}
