import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiFetch, clearCsrfToken, getHealth, setCsrfToken } from '@/services/api'
import { onUnauthenticated } from '@/services/auth-events'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mockFetch(response: Response | (() => Promise<Response>)) {
  const fn = vi.fn<typeof fetch>(
    typeof response === 'function' ? response : () => Promise.resolve(response),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('apiFetch', () => {
  it('unwraps the data envelope and sends safe defaults', async () => {
    const fetchMock = mockFetch(jsonResponse({ data: { hello: 'world' } }))

    await expect(apiFetch<{ hello: string }>('/things')).resolves.toEqual({ hello: 'world' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/things')
    expect(init?.credentials).toBe('same-origin')
    expect(init?.cache).toBe('no-store')
    expect(new Headers(init?.headers).get('Accept')).toBe('application/json')
  })

  it('cannot override credentials or cache from callers', async () => {
    const fetchMock = mockFetch(jsonResponse({ data: null }))
    await apiFetch('/things', { credentials: 'include', cache: 'force-cache' })
    const [, init] = fetchMock.mock.calls[0]
    expect(init?.credentials).toBe('same-origin')
    expect(init?.cache).toBe('no-store')
  })

  it('throws a typed ApiError for error envelopes', async () => {
    mockFetch(
      jsonResponse({ error: { code: 'NOT_FOUND', message: 'Missing', requestId: 'req-123' } }, 404),
    )

    const error = await apiFetch('/missing').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Missing',
      requestId: 'req-123',
    })
  })

  it('treats an error envelope as an error even with a 200 status', async () => {
    mockFetch(jsonResponse({ error: { code: 'BAD', message: 'Bad thing' } }))
    await expect(apiFetch('/x')).rejects.toMatchObject({ code: 'BAD', status: 200 })
  })

  it('handles non-JSON and network failures', async () => {
    mockFetch(new Response('<html>oops</html>', { status: 502 }))
    await expect(apiFetch('/x')).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 502 })

    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    await expect(apiFetch('/x')).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 })
  })

  it('rejects absolute or protocol-relative URLs', async () => {
    const fetchMock = mockFetch(jsonResponse({ data: null }))
    await expect(apiFetch('https://example.com/x')).rejects.toThrow()
    await expect(apiFetch('//example.com/x')).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('getHealth', () => {
  it('calls GET /api/v1/health and returns the status', async () => {
    const fetchMock = mockFetch(jsonResponse({ data: { status: 'ok' } }))
    await expect(getHealth()).resolves.toEqual({ status: 'ok' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/health')
    expect(init?.method).toBe('GET')
  })
})

describe('CSRF handling', () => {
  it('adds X-CSRF-Token to state-changing requests but not to GET/HEAD', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ data: null })))
    setCsrfToken('token-123')

    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE', 'post']) {
      fetchMock.mockClear()
      await apiFetch('/things', { method, body: '{}' })
      const [, init] = fetchMock.mock.calls[0]
      expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('token-123')
      expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json')
    }

    for (const method of ['GET', 'HEAD', undefined]) {
      fetchMock.mockClear()
      await apiFetch('/things', { method })
      const [, init] = fetchMock.mock.calls[0]
      expect(new Headers(init?.headers).has('X-CSRF-Token')).toBe(false)
      expect(new Headers(init?.headers).has('Content-Type')).toBe(false)
    }
  })

  it('stops sending the token once cleared', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ data: null })))
    setCsrfToken('token-123')
    clearCsrfToken()
    await apiFetch('/things', { method: 'POST', body: '{}' })
    const [, init] = fetchMock.mock.calls[0]
    expect(new Headers(init?.headers).has('X-CSRF-Token')).toBe(false)
  })

  it('does not override an explicit Content-Type or set one for non-string bodies', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ data: null })))
    await apiFetch('/things', {
      method: 'POST',
      body: 'x',
      headers: { 'Content-Type': 'text/plain' },
    })
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get('Content-Type')).toBe('text/plain')

    fetchMock.mockClear()
    await apiFetch('/things', { method: 'POST', body: new FormData() })
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).has('Content-Type')).toBe(false)
  })

  it('never writes the token to web storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    mockFetch(() => Promise.resolve(jsonResponse({ data: null })))
    setCsrfToken('secret-csrf')
    await apiFetch('/things', { method: 'POST', body: '{}' })
    expect(setItem).not.toHaveBeenCalled()
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('secret-csrf')
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain('secret-csrf')
  })
})

describe('401 handling', () => {
  it('notifies unauthenticated listeners on 401', async () => {
    mockFetch(() =>
      Promise.resolve(
        jsonResponse({ error: { code: 'UNAUTHENTICATED', message: 'No session' } }, 401),
      ),
    )
    const listener = vi.fn()
    const unsubscribe = onUnauthenticated(listener)
    await expect(apiFetch('/storage')).rejects.toMatchObject({ status: 401 })
    expect(listener).toHaveBeenCalledTimes(1)

    await expect(
      apiFetch('/auth/session', {}, { notifyUnauthenticated: false }),
    ).rejects.toMatchObject({ status: 401 })
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    await expect(apiFetch('/storage')).rejects.toMatchObject({ status: 401 })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('does not notify on other errors', async () => {
    mockFetch(() =>
      Promise.resolve(jsonResponse({ error: { code: 'FORBIDDEN', message: 'Nope' } }, 403)),
    )
    const listener = vi.fn()
    const unsubscribe = onUnauthenticated(listener)
    await expect(apiFetch('/x', { method: 'POST' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(listener).not.toHaveBeenCalled()
    unsubscribe()
  })
})
