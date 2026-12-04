import { vi } from 'vitest'

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export function errorResponse(status: number, code: string, message = code): Response {
  return jsonResponse({ error: { code, message, requestId: 'req-test' } }, status)
}

export const TEST_CSRF_TOKEN = 'csrf-test-token'

export const authenticatedSession = {
  user: { email: 'owner@example.com' },
  csrfToken: TEST_CSRF_TOKEN,
  expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
  idleTimeoutSeconds: 3600,
}

export const storageUsage = {
  limitBytes: 1024 ** 4, // 1 TB
  usedBytes: 1.5 * 1024 ** 3, // 1.5 GB
  reservedBytes: 512 * 1024 ** 2, // 512 MB
  availableBytes: 1024 ** 4 - 2 * 1024 ** 3,
  breakdown: {
    photoBytes: 1024 ** 3,
    videoBytes: 0,
    documentBytes: 0.5 * 1024 ** 3,
    otherBytes: 0,
    trashBytes: 0,
  },
}

export const uploadPolicy = {
  maxFileSizeBytes: 20 * 1024 ** 3, // 20 GiB
  multipartThresholdBytes: 100 * 1024 * 1024,
  allowed: [
    { extension: 'jpg', mimeTypes: ['image/jpeg'], category: 'photo' },
    { extension: 'png', mimeTypes: ['image/png'], category: 'photo' },
    { extension: 'mp4', mimeTypes: ['video/mp4'], category: 'video' },
    { extension: 'pdf', mimeTypes: ['application/pdf'], category: 'document' },
  ],
}

type Handler = (init: RequestInit | undefined, url: URL) => Response | Promise<Response>

/**
 * Handlers keyed by "METHOD /path" or just "/path" (any method), where path is
 * relative to /api/v1 and excludes the query string.
 */
export type ApiHandlers = Record<string, Handler>

export type SessionMock = 'authenticated' | 'unauthenticated' | 'pending'

export function defaultHandlers(session: SessionMock = 'authenticated'): ApiHandlers {
  return {
    'GET /auth/session': () => {
      if (session === 'pending') return new Promise<Response>(() => {})
      if (session === 'unauthenticated') return errorResponse(401, 'UNAUTHENTICATED')
      return jsonResponse({ data: authenticatedSession })
    },
    'GET /storage': () => jsonResponse({ data: storageUsage }),
    'GET /health': () => jsonResponse({ data: { status: 'ok' } }),
    'GET /files': () => jsonResponse({ data: [], meta: {} }),
    'GET /folders/ROOT/contents': () =>
      jsonResponse({ data: { folder: null, breadcrumbs: [], folders: [], files: [] }, meta: {} }),
    'GET /recent': () => jsonResponse({ data: [], meta: {} }),
    'GET /starred': () => jsonResponse({ data: [], meta: {} }),
    'GET /trash': () => jsonResponse({ data: [], meta: {} }),
    'GET /uploads/policy': () => jsonResponse({ data: uploadPolicy }),
  }
}

/** Install a routing `fetch` mock. Unknown routes return a 404 error envelope. */
export function mockApi(handlers: ApiHandlers) {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), 'http://localhost')
    const path = url.pathname.replace(/^\/api\/v1/, '')
    const method = (init?.method ?? 'GET').toUpperCase()
    const handler = handlers[`${method} ${path}`] ?? handlers[path]
    if (!handler) return errorResponse(404, 'NOT_FOUND')
    return handler(init, url)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
