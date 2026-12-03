/**
 * Registry of object URLs created for private content (previews, thumbnails).
 * Everything tracked here is revoked when the user signs out or the session
 * ends, so decrypted/private blobs do not outlive the session.
 */
const trackedUrls = new Set<string>()

export function trackObjectUrl(url: string): string {
  trackedUrls.add(url)
  return url
}

export function revokeObjectUrl(url: string): void {
  if (trackedUrls.delete(url)) URL.revokeObjectURL(url)
}

export function revokeAllObjectUrls(): void {
  for (const url of trackedUrls) {
    try {
      URL.revokeObjectURL(url)
    } catch {
      // Ignore: nothing else to clean up for this URL.
    }
  }
  trackedUrls.clear()
}

export function trackedObjectUrlCount(): number {
  return trackedUrls.size
}
