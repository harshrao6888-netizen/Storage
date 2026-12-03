import { ApiError } from '@/services/api'

export interface FriendlyError {
  message: string
  /** Whether retrying the whole pipeline could plausibly succeed. */
  retryable: boolean
}

const API_MESSAGES: Record<string, FriendlyError> = {
  VALIDATION_FAILED: { message: "This file couldn't be uploaded.", retryable: false },
  UNSUPPORTED_FILE_TYPE: { message: "This file type isn't supported.", retryable: false },
  FILE_TOO_LARGE: { message: "Files this large aren't supported yet.", retryable: false },
  QUOTA_EXCEEDED: { message: 'Not enough storage space for this file.', retryable: true },
  RATE_LIMITED: { message: 'Too many uploads right now. Try again shortly.', retryable: true },
  UPLOAD_NOT_RECEIVED: {
    message: "The file didn't reach storage. Try again.",
    retryable: true,
  },
  UPLOAD_VERIFICATION_FAILED: {
    message: "The file couldn't be verified. Its contents may not match its type.",
    retryable: false,
  },
  UPLOAD_EXPIRED: { message: 'The upload took too long and expired.', retryable: true },
  UPLOAD_NOT_ACTIVE: { message: 'This upload is no longer active.', retryable: true },
  NETWORK_ERROR: { message: 'Network error. Check your connection.', retryable: true },
  UNAUTHENTICATED: { message: 'Your session has ended. Sign in again.', retryable: false },
}

const GENERIC: FriendlyError = { message: 'Upload failed.', retryable: true }

/** Map any pipeline error to a user-facing message. Never exposes server/S3 text. */
export function toFriendlyError(error: unknown): FriendlyError {
  if (error instanceof ApiError) {
    if (error.status === 401) return API_MESSAGES.UNAUTHENTICATED
    return API_MESSAGES[error.code] ?? GENERIC
  }
  return GENERIC
}
