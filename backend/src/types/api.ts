import type { ErrorCode, ErrorDetail } from '../utils/errors.ts';

/** Successful response envelope. */
export interface ApiSuccessBody<T> {
  data: T;
  meta?: {
    /** Opaque pagination cursor; absent when there are no more results. */
    nextCursor?: string;
  };
}

/** Error response envelope. Never contains stack traces, secrets, or internal identifiers. */
export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
    details?: ErrorDetail[];
  };
}
