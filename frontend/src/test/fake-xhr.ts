import { vi } from 'vitest'

type Handler = ((event: ProgressEvent) => void) | null

/** Minimal XMLHttpRequest stand-in for presigned S3 POST / multipart PUT uploads. */
export class FakeXHR {
  static instances: FakeXHR[] = []

  method = ''
  url = ''
  body: FormData | Blob | null = null
  withCredentials: boolean | undefined = undefined
  status = 0
  aborted = false
  failed = false
  readonly headers: Record<string, string> = {}
  readonly upload: { onprogress: Handler } = { onprogress: null }
  onload: Handler = null
  onerror: Handler = null
  ontimeout: Handler = null
  onabort: Handler = null

  constructor() {
    FakeXHR.instances.push(this)
  }

  open(method: string, url: string) {
    this.method = method
    this.url = url
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }

  send(body: FormData | Blob) {
    this.body = body
  }

  abort() {
    this.aborted = true
    this.onabort?.(new ProgressEvent('abort'))
  }

  // ---- test controls ----

  progress(loaded: number, total: number) {
    this.upload.onprogress?.(
      new ProgressEvent('progress', { lengthComputable: true, loaded, total }),
    )
  }

  respond(status: number) {
    this.status = status
    this.onload?.(new ProgressEvent('load'))
  }

  fail() {
    this.failed = true
    this.onerror?.(new ProgressEvent('error'))
  }
}

export function installFakeXHR() {
  FakeXHR.instances = []
  vi.stubGlobal('XMLHttpRequest', FakeXHR)
  return FakeXHR
}

export function lastXHR(): FakeXHR {
  const xhr = FakeXHR.instances.at(-1)
  if (!xhr) throw new Error('No XMLHttpRequest was created')
  return xhr
}
