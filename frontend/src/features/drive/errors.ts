import { ApiError } from '@/services/api'

export type DriveOperation =
  'rename' | 'move' | 'star' | 'trash' | 'restore' | 'delete' | 'create-folder' | 'load'

const GENERIC = 'Something went wrong. Please try again.'

const CONFLICT_MESSAGES: Partial<Record<DriveOperation, string>> = {
  move: "Can't move a folder into itself or one of its own subfolders. If that's not the case, the item changed while you were working — refresh and try again.",
  rename: 'This item changed while you were working. Refresh and try again.',
  'create-folder': "That folder couldn't be created. Refresh and try again.",
}

const NOT_FOUND_MESSAGES: Partial<Record<DriveOperation, string>> = {
  move: 'The item or the destination folder no longer exists. It may have been moved or deleted.',
  'create-folder': 'The folder you are creating this in no longer exists.',
  restore: 'This item is no longer in the trash.',
  delete: 'This item is no longer in the trash.',
}

/**
 * Map an API error to a fixed, user-facing message. Server-provided text is
 * never shown, so it cannot leak internals or inject content.
 */
export function friendlyError(error: unknown, operation: DriveOperation): string {
  if (!(error instanceof ApiError)) return GENERIC
  if (error.status === 401) return 'Your session has ended. Sign in again.'
  switch (error.code) {
    case 'CONFLICT':
      return CONFLICT_MESSAGES[operation] ?? 'This item changed. Refresh and try again.'
    case 'NOT_FOUND':
      return (
        NOT_FOUND_MESSAGES[operation] ??
        'This item no longer exists. It may have been moved or deleted.'
      )
    case 'VALIDATION_FAILED':
      return operation === 'rename' || operation === 'create-folder'
        ? "That name isn't allowed. Try a different name."
        : "That request wasn't valid. Refresh and try again."
    case 'RATE_LIMITED':
      return 'Too many requests right now. Wait a moment and try again.'
    case 'NETWORK_ERROR':
      return 'Network error. Check your connection and try again.'
    default:
      return GENERIC
  }
}
