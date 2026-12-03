import { fileExtension } from '@/features/uploads/policy'
import type { FileCategory, FileDto } from '@/types/api'

export type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'none'

export const CATEGORY_LABELS: Record<FileCategory, string> = {
  photo: 'Photo',
  video: 'Video',
  document: 'Document',
  other: 'Other',
}

function mime(file: Pick<FileDto, 'mimeType'>): string {
  return (file.mimeType || '').toLowerCase()
}

export function previewKind(file: Pick<FileDto, 'mimeType' | 'previewable'>): PreviewKind {
  if (!file.previewable) return 'none'
  const type = mime(file)
  if (type.startsWith('image/')) return 'image'
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  if (type === 'application/pdf') return 'pdf'
  return 'none'
}

export type FileIconKind = 'image' | 'video' | 'audio' | 'document' | 'file'

export function fileIconKind(file: Pick<FileDto, 'mimeType' | 'category'>): FileIconKind {
  const type = mime(file)
  if (type.startsWith('image/') || file.category === 'photo') return 'image'
  if (type.startsWith('video/') || file.category === 'video') return 'video'
  if (type.startsWith('audio/')) return 'audio'
  if (file.category === 'document' || type === 'application/pdf' || type.startsWith('text/')) {
    return 'document'
  }
  return 'file'
}

/** e.g. "JPG photo", "PDF document", "Other". */
export function fileTypeLabel(file: Pick<FileDto, 'name' | 'category'>): string {
  const ext = fileExtension(file.name).toUpperCase()
  const label = CATEGORY_LABELS[file.category] ?? 'File'
  return ext ? `${ext} ${label.toLowerCase()}` : label
}

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

export function formatDate(iso: string, withTime = false): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return (withTime ? dateTimeFormatter : dateFormatter).format(date)
}
