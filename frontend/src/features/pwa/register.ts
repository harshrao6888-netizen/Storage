/**
 * Register the hand-written service worker (public/sw.js). Production only:
 * in development Vite serves unhashed modules that must never be cached.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {
      // Installability is optional; the app works without a service worker.
    })
  })
}
