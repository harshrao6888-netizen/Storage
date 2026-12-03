import { emitUnauthenticated } from '@/services/auth-events'
import type { ApiErrorBody, HealthStatus } from '@/types/api'

export const API_BASE = '/api/v1'

/**
 * CSRF token for the current session. Held ONLY in module memory — never in
 * localStorage, sessionStorage, IndexedDB or cookies readable by JS.
 */
let csrfToken: string | null = null

export function setCsrfToken(token: string): void {
  csrfToken = token
}

export function clearCsrfToken(): void {
  csrfToken = null
}

export function hasCsrfToken(): boolean {
  return csrfToken !== null
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export interface ApiFetchOptions {
  /**
   * Emit the global "unauthenticated" event on a 401. Defaults to true; the
   * session probe and logout handle 401 themselves and opt out.
   */
  notifyUnauthenticated?: boolean
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly requestId?: string

  constructor(status: number, body: ApiErrorBody) {
    super(body.message)
    this.name = 'ApiError'
    this.status = status
    this.code = body.code
    this.requestId = body.requestId
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function toErrorBody(value: unknown, status: number): ApiErrorBody {
  if (isRecord(value) && isRecord(value.error)) {
    const { code, message, requestId } = value.error
    return {
      code: typeof code === 'string' ? code : 'UNKNOWN_ERROR',
      message: typeof message === 'string' ? message : 'Request failed',
      requestId: typeof requestId === 'string' ? requestId : undefined,
    }
  }
  return { code: 'HTTP_ERROR', message: `Request failed with status ${status}` }
}

function buildUrl(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//') || /^[a-z][a-z\d+\-.]*:/i.test(path)) {
    throw new Error('apiFetch only accepts relative API paths starting with "/"')
  }
  return `${API_BASE}${path}`
}

export interface ApiResult<T, M = Record<string, unknown>> {
  data: T
  meta: M
}

async function request<T, M>(
  path: string,
  init: RequestInit,
  { notifyUnauthenticated = true }: ApiFetchOptions,
): Promise<ApiResult<T, M>> {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')

  const method = (init.method ?? 'GET').toUpperCase()
  if (!SAFE_METHODS.has(method) && csrfToken) {
    headers.set('X-CSRF-Token', csrfToken)
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  let response: Response
  try {
    response = await fetch(buildUrl(path), {
      ...init,
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
    })
  } catch (error) {
    // Let callers distinguish deliberate cancellation from network failures.
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError(0, { code: 'NETWORK_ERROR', message: 'Unable to reach the server' })
  }

  if (response.status === 401 && notifyUnauthenticated) {
    emitUnauthenticated()
  }

  let body: unknown = null
  const text = await response.text()
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      throw new ApiError(response.status, {
        code: 'INVALID_RESPONSE',
        message: 'Server returned an invalid response',
      })
    }
  }

  if (!response.ok || (isRecord(body) && 'error' in body)) {
    throw new ApiError(response.status, toErrorBody(body, response.status))
  }

  if (!isRecord(body) || !('data' in body)) {
    throw new ApiError(response.status, {
      code: 'INVALID_RESPONSE',
      message: 'Server returned an unexpected response',
    })
  }

  const meta = isRecord(body.meta) ? body.meta : {}
  return { data: body.data as T, meta: meta as M }
}

/**
 * Fetch a same-origin JSON API endpoint under /api/v1 and unwrap the
 * `{ data }` envelope. Throws `ApiError` for `{ error }` envelopes, non-2xx
 * responses or unparseable bodies.
 */
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  options: ApiFetchOptions = {},
): Promise<T> {
  const { data } = await request<T, Record<string, unknown>>(path, init, options)
  return data
}

/** Like `apiFetch`, but also returns the envelope's `meta` (e.g. `nextCursor`). */
export function apiFetchWithMeta<T, M = Record<string, unknown>>(
  path: string,
  init: RequestInit = {},
  options: ApiFetchOptions = {},
): Promise<ApiResult<T, M>> {
  return request<T, M>(path, init, options)
}

export function getHealth(signal?: AbortSignal): Promise<HealthStatus> {
  return apiFetch<HealthStatus>('/health', { method: 'GET', signal })
}
