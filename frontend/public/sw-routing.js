/*
 * Personal Drive service worker routing rules (classic script, loaded by
 * /sw.js via importScripts and unit-tested from src/features/pwa).
 *
 * Privacy rule: only static, public, content-hashed build output and the
 * app shell are ever cached. API responses (file data, previews, thumbnails,
 * session), cross-origin requests (S3, Cognito), non-GET requests and Range
 * requests always go straight to the network and are never stored.
 */
;(function (scope) {
  'use strict'

  // Bump when caching behaviour or the shell list changes; old caches are deleted on activate.
  var CACHE_VERSION = 'v1'
  var CACHE_PREFIX = 'personal-drive-'
  var SHELL_CACHE = CACHE_PREFIX + 'shell-' + CACHE_VERSION
  var ASSET_CACHE = CACHE_PREFIX + 'assets-' + CACHE_VERSION
  var MAX_ASSET_ENTRIES = 120

  var SHELL_URLS = [
    '/',
    '/index.html',
    '/manifest.webmanifest',
    '/favicon.svg',
    '/icons/icon.svg',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    '/icons/icon-maskable-512.png',
    '/icons/apple-touch-icon.png',
  ]

  function header(request, name) {
    var headers = request && request.headers
    if (!headers) return null
    if (typeof headers.get === 'function') return headers.get(name)
    return headers[name] || headers[name.toLowerCase()] || null
  }

  /**
   * Decide how a request is handled:
   *  - 'cache-first': same-origin hashed /assets/* and /icons/* (public, immutable)
   *  - 'navigation':  page loads; network first, offline fallback to cached /index.html (never stored)
   *  - 'shell':       the manifest; network first, offline fallback to the install-time copy
   *  - 'network-only': everything else — never read from or written to a cache
   */
  function route(request, origin) {
    if (!request || String(request.method || 'GET').toUpperCase() !== 'GET') return 'network-only'
    var url
    try {
      url = new URL(request.url)
    } catch (e) {
      return 'network-only'
    }
    if (url.origin !== origin) return 'network-only'
    if (header(request, 'range') !== null) return 'network-only'
    var path = url.pathname
    var lower = path.toLowerCase()
    if (lower === '/api' || lower.indexOf('/api/') === 0) return 'network-only'
    if (lower === '/sw.js' || lower === '/sw-routing.js') return 'network-only'
    if (request.mode === 'navigate') return 'navigation'
    if (url.search) return 'network-only'
    if (
      path.indexOf('/assets/') === 0 ||
      path.indexOf('/icons/') === 0 ||
      path === '/favicon.svg'
    ) {
      return 'cache-first'
    }
    if (path === '/manifest.webmanifest') return 'shell'
    return 'network-only'
  }

  /** Whether a response may be stored: a complete, same-origin, successful one. */
  function isCacheableResponse(response) {
    if (!response || !response.ok || response.status !== 200) return false
    if (response.type && response.type !== 'basic') return false
    var cacheControl = header(response, 'cache-control')
    return !(cacheControl && /no-store|private/i.test(cacheControl))
  }

  scope.PD_SW_ROUTING = {
    CACHE_VERSION: CACHE_VERSION,
    CACHE_PREFIX: CACHE_PREFIX,
    SHELL_CACHE: SHELL_CACHE,
    ASSET_CACHE: ASSET_CACHE,
    MAX_ASSET_ENTRIES: MAX_ASSET_ENTRIES,
    SHELL_URLS: SHELL_URLS,
    route: route,
    isCacheableResponse: isCacheableResponse,
  }
})(self)
