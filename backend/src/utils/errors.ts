export type ErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'UNSUPPORTED_FILE_TYPE'
  | 'FILE_TOO_LARGE'
  | 'QUOTA_EXCEEDED'
  | 'UPLOAD_NOT_RECEIVED'
  | 'UPLOAD_VERIFICATION_FAILED'
  | 'UPLOAD_EXPIRED'
  | 'UPLOAD_NOT_ACTIVE'
  | 'PREVIEW_UNSUPPORTED'
  | 'RATE_LIMITED'
  | 'REQUEST_TIMEOUT'
  | 'INTERNAL_ERROR'
  | 'SERVICE_UNAVAILABLE';

export interface ErrorDetail {
  path: string;
  message: string;
}

/**
 * An error that is safe to show to clients. Its message must never contain secrets,
 * internal identifiers, S3 keys, or private file metadata.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: ErrorDetail[] | undefined;

  constructor(status: number, code: ErrorCode, message: string, details?: ErrorDetail[]) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static notFound(message = 'Resource not found'): AppError {
    // Used for both "does not exist" and "not yours" to prevent resource enumeration.
    return new AppError(404, 'NOT_FOUND', message);
  }
}
