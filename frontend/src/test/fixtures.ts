import { jsonResponse } from '@/test/api-mock'
import type { Breadcrumb, FileDto, FolderDto } from '@/types/api'

/** Synthetic data only — never real media or names. */
export function makeFile(id: string, overrides: Partial<FileDto> = {}): FileDto {
  return {
    id,
    name: `${id}.jpg`,
    mimeType: 'image/jpeg',
    category: 'photo',
    sizeBytes: 2048,
    createdAt: '2026-03-04T10:00:00.000Z',
    updatedAt: '2026-03-04T10:00:00.000Z',
    isStarred: false,
    folderId: 'ROOT',
    previewable: true,
    hasThumbnail: false,
    ...overrides,
  }
}

export function makeFolder(id: string, overrides: Partial<FolderDto> = {}): FolderDto {
  return {
    id,
    name: `Folder ${id}`,
    parentId: 'ROOT',
    createdAt: '2026-02-01T10:00:00.000Z',
    updatedAt: '2026-02-01T10:00:00.000Z',
    ...overrides,
  }
}

export function contentsResponse({
  folder = null,
  breadcrumbs = [],
  folders = [],
  files = [],
  nextCursor,
}: {
  folder?: FolderDto | null
  breadcrumbs?: Breadcrumb[]
  folders?: FolderDto[]
  files?: FileDto[]
  nextCursor?: string
} = {}): Response {
  return jsonResponse({
    data: { folder, breadcrumbs, folders, files },
    meta: nextCursor ? { nextCursor } : {},
  })
}

/** Parsed JSON bodies of every fetch call matching `METHOD path`. */
export function requestBodies(
  fetchMock: { mock: { calls: [RequestInfo | URL, RequestInit?][] } },
  method: string,
  path: string,
): unknown[] {
  return fetchMock.mock.calls
    .filter(([url, init]) => {
      const u = new URL(String(url), 'http://localhost')
      return (init?.method ?? 'GET').toUpperCase() === method && u.pathname === `/api/v1${path}`
    })
    .map(([, init]) => (typeof init?.body === 'string' ? JSON.parse(init.body) : undefined))
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
