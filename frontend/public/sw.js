/*
 * Personal Drive service worker. Hand-written, no build plugin.
 * See sw-routing.js for what may be cached (only public static files).
 */
/* global importScripts, caches, clients */
importScripts('/sw-routing.js')
;(function (sw) {
  'use strict'
  var R = sw.PD_SW_ROUTING

  sw.addEventListener('install', function (event) {
    event.waitUntil(
      caches
        .open(R.SHELL_CACHE)
        .then(function (cache) {
          return cache.addAll(
            R.SHELL_URLS.map(function (url) {
              return new Request(url, { cache: 'reload', credentials: 'same-origin' })
            }),
          )
        })
        .then(function () {
          return sw.skipWaiting()
        }),
    )
  })

  sw.addEventListener('activate', function (event) {
    event.waitUntil(
      caches
        .keys()
        .then(function (keys) {
          return Promise.all(
            keys
              .filter(function (key) {
                return (
                  key.indexOf(R.CACHE_PREFIX) === 0 &&
                  key !== R.SHELL_CACHE &&
                  key !== R.ASSET_CACHE
                )
              })
              .map(function (key) {
                return caches.delete(key)
              }),
          )
        })
        .then(function () {
          return sw.clients.claim()
        }),
    )
  })

  function trim(cache) {
    return cache.keys().then(function (keys) {
      var excess = keys.length - R.MAX_ASSET_ENTRIES
      var deletions = []
      for (var i = 0; i < excess; i += 1) deletions.push(cache.delete(keys[i]))
      return Promise.all(deletions)
    })
  }

  function cacheFirst(request) {
    return caches.match(request).then(function (cached) {
      if (cached) return cached
      return fetch(request).then(function (response) {
        if (R.isCacheableResponse(response)) {
          var copy = response.clone()
          caches.open(R.ASSET_CACHE).then(function (cache) {
            return cache.put(request, copy).then(function () {
              return trim(cache)
            })
          })
        }
        return response
      })
    })
  }

  function networkFirst(request, fallbackUrl) {
    return fetch(request).catch(function (error) {
      return caches.match(fallbackUrl, { cacheName: R.SHELL_CACHE }).then(function (cached) {
        if (cached) return cached
        throw error
      })
    })
  }

  sw.addEventListener('fetch', function (event) {
    var request = event.request
    var decision = R.route(request, sw.location.origin)
    // 'network-only': don't call respondWith; the browser handles it untouched.
    if (decision === 'cache-first') event.respondWith(cacheFirst(request))
    else if (decision === 'navigation') event.respondWith(networkFirst(request, '/index.html'))
    else if (decision === 'shell') event.respondWith(networkFirst(request, request.url))
  })
})(self)
