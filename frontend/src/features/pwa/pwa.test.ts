import { describe, expect, it, vi } from 'vitest'
import indexHtml from '../../../index.html?raw'
import manifestSource from '../../../public/manifest.webmanifest?raw'
import routingSource from '../../../public/sw-routing.js?raw'
import swSource from '../../../public/sw.js?raw'
import { isPublicStaticPath, purgePrivateCacheEntries } from '@/features/pwa/caches'

const ORIGIN = 'https://drive.example.test'

interface Routing {
  CACHE_PREFIX: string
  SHELL_CACHE: string
  ASSET_CACHE: string
  SHELL_URLS: string[]
  route: (request: unknown, origin: string) => string
  isCacheableResponse: (response: unknown) => boolean
}

/** Evaluate the exact shipped classic script against a fake `self`. */
function loadRouting(): Routing {
  const scope: { PD_SW_ROUTING?: Routing } = {}
  new Function('self', routingSource)(scope)
  if (!scope.PD_SW_ROUTING) throw new Error('routing not exported')
  return scope.PD_SW_ROUTING
}

function req(
  path: string,
  { method = 'GET', mode = 'cors', headers = {} as Record<string, string> } = {},
) {
  const url = path.startsWith('http') ? path : `${ORIGIN}${path}`
  return { url, method, mode, headers: new Headers(headers) }
}

describe('service worker routing (public/sw-routing.js)', () => {
  const { route } = loadRouting()

  it.each([
    ['/api/v1/files/x/preview'],
    ['/api/v1/files/x/thumbnail'],
    ['/api/v1/files/x/download'],
    ['/api/v1/auth/session'],
    ['/API/v1/files'],
    ['/api'],
  ])('never caches API path %s', (path) => {
    expect(route(req(path), ORIGIN)).toBe('network-only')
    // Not even as a navigation (downloads navigate to /api/...).
    expect(route(req(path, { mode: 'navigate' }), ORIGIN)).toBe('network-only')
  })

  it('never caches cross-origin requests (S3, Cognito)', () => {
    expect(route(req('https://bucket.s3.amazonaws.com/u/1/object?X-Amz-Signature=s'), ORIGIN)).toBe(
      'network-only',
    )
    expect(route(req('https://bucket.s3.amazonaws.com/assets/index-abc.js'), ORIGIN)).toBe(
      'network-only',
    )
    expect(
      route(req('https://auth.example.amazoncognito.com/login', { mode: 'navigate' }), ORIGIN),
    ).toBe('network-only')
  })

  it('never caches non-GET requests', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) {
      expect(route(req('/assets/index-abc.js', { method }), ORIGIN)).toBe('network-only')
    }
    expect(route(req('/api/v1/uploads/initiate', { method: 'POST' }), ORIGIN)).toBe('network-only')
  })

  it('never caches Range requests', () => {
    expect(route(req('/assets/index-abc.js', { headers: { Range: 'bytes=0-99' } }), ORIGIN)).toBe(
      'network-only',
    )
  })

  it('caches hashed build assets and icons cache-first', () => {
    expect(route(req('/assets/index-abc.js'), ORIGIN)).toBe('cache-first')
    expect(route(req('/assets/index-abc.css'), ORIGIN)).toBe('cache-first')
    expect(route(req('/icons/icon-192.png'), ORIGIN)).toBe('cache-first')
    expect(route(req('/assets/index-abc.js?v=1'), ORIGIN)).toBe('network-only')
  })

  it('uses network-first for page navigations and leaves everything else alone', () => {
    expect(route(req('/photos', { mode: 'navigate' }), ORIGIN)).toBe('navigation')
    expect(route(req('/', { mode: 'navigate' }), ORIGIN)).toBe('navigation')
    expect(route(req('/sw.js'), ORIGIN)).toBe('network-only')
    expect(route(req('/something.json'), ORIGIN)).toBe('network-only')
  })

  it('only stores complete, same-origin, storable responses', () => {
    const { isCacheableResponse } = loadRouting()
    const ok = new Response('x', { status: 200 })
    expect(isCacheableResponse({ ok: true, status: 200, type: 'basic', headers: ok.headers })).toBe(
      true,
    )
    expect(isCacheableResponse({ ok: true, status: 206, type: 'basic', headers: ok.headers })).toBe(
      false,
    )
    expect(
      isCacheableResponse({ ok: true, status: 200, type: 'opaque', headers: ok.headers }),
    ).toBe(false)
    expect(
      isCacheableResponse({
        ok: true,
        status: 200,
        type: 'basic',
        headers: new Headers({ 'Cache-Control': 'private, no-store' }),
      }),
    ).toBe(false)
  })
})

describe('service worker (public/sw.js)', () => {
  function loadWorker() {
    const listeners: Record<string, (event: unknown) => void> = {}
    const store = new Map<string, Map<string, Response>>()
    const put = vi.fn(async (cacheName: string, key: string, response: Response) => {
      store.get(cacheName)?.set(key, response)
    })
    const keyOf = (request: unknown) =>
      typeof request === 'string' ? request : (request as { url: string }).url
    const fakeCaches = {
      open: vi.fn(async (name: string) => {
        if (!store.has(name)) store.set(name, new Map())
        return {
          addAll: vi.fn(async () => undefined),
          put: (request: unknown, response: Response) => put(name, keyOf(request), response),
          keys: async () => [],
          delete: async () => true,
        }
      }),
      match: vi.fn(async () => undefined),
      keys: vi.fn(async () => [...store.keys(), 'personal-drive-assets-v0', 'unrelated-cache']),
      delete: vi.fn(async () => true),
    }
    // Same-origin fetches in a browser produce 'basic' responses (Node reports 'default').
    const network = vi.fn(async () =>
      Object.defineProperty(new Response('body', { status: 200 }), 'type', { value: 'basic' }),
    )
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        listeners[type] = listener
      },
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn() },
    }
    const importScripts = () => new Function('self', routingSource)(self)
    new Function('self', 'importScripts', 'caches', 'fetch', 'Request', swSource)(
      self,
      importScripts,
      fakeCaches,
      network,
      class {
        url: string
        constructor(url: string) {
          this.url = url
        }
      },
    )

    async function dispatchFetch(request: ReturnType<typeof req>) {
      const respondWith = vi.fn()
      listeners.fetch({ request, respondWith })
      if (respondWith.mock.calls.length) await respondWith.mock.calls[0][0]
      await new Promise((resolve) => setTimeout(resolve, 0))
      return respondWith
    }
    return { listeners, fakeCaches, put, network, dispatchFetch }
  }

  it('does not intercept (or cache) API, cross-origin, POST or Range requests', async () => {
    const { dispatchFetch, put } = loadWorker()
    for (const request of [
      req('/api/v1/files/x/preview'),
      req('/api/v1/auth/session'),
      req('https://bucket.s3.amazonaws.com/obj'),
      req('/assets/index-abc.js', { method: 'POST' }),
      req('/assets/index-abc.js', { headers: { Range: 'bytes=0-' } }),
    ]) {
      const respondWith = await dispatchFetch(request)
      expect(respondWith).not.toHaveBeenCalled()
    }
    expect(put).not.toHaveBeenCalled()
  })

  it('caches hashed assets after the first network fetch', async () => {
    const { dispatchFetch, put, network } = loadWorker()
    const respondWith = await dispatchFetch(req('/assets/index-abc.js'))
    expect(respondWith).toHaveBeenCalled()
    expect(network).toHaveBeenCalled()
    expect(put).toHaveBeenCalledWith(
      'personal-drive-assets-v1',
      `${ORIGIN}/assets/index-abc.js`,
      expect.any(Response),
    )
  })

  it('deletes old versioned caches on activate, leaving unrelated caches', async () => {
    const { listeners, fakeCaches } = loadWorker()
    let done: Promise<unknown> = Promise.resolve()
    listeners.activate({ waitUntil: (p: Promise<unknown>) => (done = p) })
    await done
    expect(fakeCaches.delete).toHaveBeenCalledWith('personal-drive-assets-v0')
    expect(fakeCaches.delete).not.toHaveBeenCalledWith('unrelated-cache')
  })
})

describe('web app manifest and index.html', () => {
  const manifest = JSON.parse(manifestSource) as {
    name: string
    short_name: string
    start_url: string
    scope: string
    display: string
    theme_color: string
    background_color: string
    icons: { src: string; sizes: string; type: string; purpose: string }[]
  }

  it('has the fields required for installation', () => {
    expect(manifest).toMatchObject({
      name: 'Personal Drive',
      short_name: 'Drive',
      start_url: '/',
      scope: '/',
      display: 'standalone',
    })
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('lists SVG, 192px, 512px and maskable icons', () => {
    const find = (sizes: string, purpose: string) =>
      manifest.icons.find((icon) => icon.sizes === sizes && icon.purpose === purpose)
    expect(find('any', 'any')?.type).toBe('image/svg+xml')
    expect(find('192x192', 'any')?.type).toBe('image/png')
    expect(find('512x512', 'any')?.type).toBe('image/png')
    expect(find('512x512', 'maskable')?.type).toBe('image/png')
  })

  it('every manifest icon is precached by the service worker', () => {
    const { SHELL_URLS } = loadRouting()
    for (const icon of manifest.icons) expect(SHELL_URLS).toContain(icon.src)
  })

  it('links the manifest, apple-touch-icon and theme colour', () => {
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
    expect(indexHtml).toContain(
      '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />',
    )
    expect(indexHtml).toMatch(/<meta name="theme-color"/)
    expect(indexHtml).toContain('viewport-fit=cover')
  })
})

describe('sign-out cache purge', () => {
  it('keeps only public static files in the service worker caches', async () => {
    const deleted: string[] = []
    const entries = [
      '/assets/index-abc.js',
      '/icons/icon-192.png',
      '/index.html',
      '/api/v1/files/x/preview',
      '/somewhere/private',
    ].map((path) => ({ url: `${window.location.origin}${path}` }))
    vi.stubGlobal('caches', {
      keys: async () => ['personal-drive-assets-v1', 'other'],
      open: async () => ({
        keys: async () => entries,
        delete: async (request: { url: string }) => {
          deleted.push(new URL(request.url).pathname)
          return true
        },
      }),
    })
    await purgePrivateCacheEntries()
    expect(deleted).toEqual(['/api/v1/files/x/preview', '/somewhere/private'])
    expect(isPublicStaticPath('/assets/x.js')).toBe(true)
    expect(isPublicStaticPath('/api/v1/x')).toBe(false)
  })
})
