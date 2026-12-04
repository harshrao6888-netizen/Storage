/** Same prefix as public/sw-routing.js. */
export const SW_CACHE_PREFIX = 'personal-drive-'

/** Paths the service worker is allowed to keep: public static files only. */
export function isPublicStaticPath(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/index.html' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/favicon.svg' ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/icons/')
  )
}

/**
 * Defence in depth for sign-out: the service worker never stores private
 * responses by design, but drop anything in its caches that isn't a public
 * static file, just in case. Best effort and silent.
 */
export async function purgePrivateCacheEntries(): Promise<void> {
  if (typeof caches === 'undefined') return
  try {
    const names = (await caches.keys()).filter((name) => name.startsWith(SW_CACHE_PREFIX))
    for (const name of names) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const url = new URL(request.url)
        if (
          url.origin !== window.location.origin ||
          !isPublicStaticPath(url.pathname) ||
          url.search
        ) {
          await cache.delete(request)
        }
      }
    }
  } catch {
    // Storage may be unavailable (private mode); nothing to clean then.
  }
}
