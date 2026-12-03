import type { UploadPolicy } from '@/types/api'
import { formatBytes } from '@/utils/formatBytes'

function normalizeExtension(extension: string): string {
  return extension.trim().replace(/^\.+/, '').toLowerCase()
}

/** Lower-case extension without the dot, or '' when the name has none. */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toLowerCase()
}

/** Value for `<input type="file" accept>`: allowed extensions plus their MIME types. */
export function buildAcceptAttribute(policy: UploadPolicy | undefined): string | undefined {
  if (!policy || policy.allowed.length === 0) return undefined
  const values = new Set<string>()
  for (const entry of policy.allowed) {
    const ext = normalizeExtension(entry.extension)
    if (ext) values.add(`.${ext}`)
    for (const mime of entry.mimeTypes) {
      if (/^[\w.+-]+\/[\w.+*-]+$/.test(mime)) values.add(mime.toLowerCase())
    }
  }
  return [...values].join(',')
}

/**
 * Client-side pre-validation. Returns a friendly error message, or null when
 * the file may be sent to the server (which remains authoritative).
 */
export function validateFile(
  file: { name: string; size: number },
  policy: UploadPolicy,
): string | null {
  const ext = fileExtension(file.name)
  const allowed = policy.allowed.some((entry) => normalizeExtension(entry.extension) === ext)
  if (!ext || !allowed) return "This file type isn't supported."
  if (file.size > policy.maxFileSizeBytes) {
    return `Files larger than ${formatBytes(policy.maxFileSizeBytes)} aren't supported yet.`
  }
  return null
}
