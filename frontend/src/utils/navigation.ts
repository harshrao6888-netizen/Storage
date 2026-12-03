/**
 * Full-page navigation. Wrapped in a module so tests can observe it (jsdom's
 * `window.location.assign` cannot be spied on directly).
 */
export function assignLocation(url: string): void {
  window.location.assign(url)
}
