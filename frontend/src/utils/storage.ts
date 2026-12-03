/**
 * Safe wrappers around localStorage. Storage can throw (private mode, quota,
 * disabled cookies), so every access is guarded. Only non-sensitive UI
 * preferences are persisted here — never tokens or user data.
 */
export function readPreference(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writePreference(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Ignore: preference simply won't persist.
  }
}
