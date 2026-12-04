import type { FileDto } from '@/types/api'

/** "0:07", "12:34", "1:02:03". Empty string when unknown. */
export function formatDuration(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return ''
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** Spoken form for screen readers, e.g. "1 hour 2 minutes 3 seconds". */
export function durationLabel(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return ''
  const total = Math.round(seconds)
  const parts: string[] = []
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  if (h) parts.push(unit(h, 'hour'))
  if (m) parts.push(unit(m, 'minute'))
  if (s || parts.length === 0) parts.push(unit(s, 'second'))
  return parts.join(' ')
}

export function formatDimensions(file: Pick<FileDto, 'width' | 'height'>): string | null {
  if (!file.width || !file.height) return null
  return `${file.width} × ${file.height}`
}

export interface MonthGroup {
  /** "2026-12" (local time). */
  key: string
  /** e.g. "December 2026". */
  label: string
  files: FileDto[]
}

const monthFormatter = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })

/**
 * Group files (already sorted newest first) by the month they were uploaded,
 * in local time. Upload date, not capture date: EXIF is never read.
 */
export function groupByUploadMonth(files: readonly FileDto[]): MonthGroup[] {
  const groups: MonthGroup[] = []
  const byKey = new Map<string, MonthGroup>()
  for (const file of files) {
    const date = new Date(file.createdAt)
    const valid = !Number.isNaN(date.getTime())
    const key = valid
      ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
      : 'unknown'
    let group = byKey.get(key)
    if (!group) {
      group = { key, label: valid ? monthFormatter.format(date) : 'Unknown date', files: [] }
      byKey.set(key, group)
      groups.push(group)
    }
    group.files.push(file)
  }
  return groups
}
