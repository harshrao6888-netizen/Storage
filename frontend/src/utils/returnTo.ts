const FALLBACK = '/'
const MAX_LENGTH = 2048
/** Public auth pages are never valid post-login destinations (avoids loops). */
const AUTH_PATHS = new Set(['/login', '/signed-out'])

/**
 * Validate a post-login destination. Only same-origin relative paths that
 * start with a single "/" are allowed; anything else falls back to "/".
 */
export function sanitizeReturnTo(value: string | null | undefined): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_LENGTH) return FALLBACK
  if (!value.startsWith('/') || value.startsWith('//')) return FALLBACK
  // Backslashes are normalised to "/" by browsers ("/\evil.com" → "//evil.com").
  if (value.includes('\\')) return FALLBACK
  // Reject control characters and whitespace that browsers may strip.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\s]/.test(value)) return FALLBACK

  let url: URL
  try {
    url = new URL(value, 'https://drive.invalid')
  } catch {
    return FALLBACK
  }
  if (url.origin !== 'https://drive.invalid') return FALLBACK
  if (AUTH_PATHS.has(url.pathname)) return FALLBACK
  return value
}
