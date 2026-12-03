import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import type { ApiErrorBody } from '../types/api.ts';
import { AppError } from '../utils/errors.ts';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', 'Route not found'));
};

/** Errors thrown by express.json() carry `type` and `status`. */
function isBodyParserError(err: unknown): err is { type: string; status: number } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    typeof (err as { type: unknown }).type === 'string' &&
    'status' in err
  );
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  if (err instanceof ZodError) {
    // Report field paths and rule messages; never echo the submitted values.
    return new AppError(
      400,
      'VALIDATION_FAILED',
      'The request is invalid.',
      err.issues.map((i) => ({ path: i.path.join('.') || '(root)', message: i.message })),
    );
  }

  if (isBodyParserError(err)) {
    switch (err.type) {
      case 'entity.too.large':
        return new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.');
      case 'entity.parse.failed':
        return new AppError(400, 'BAD_REQUEST', 'The request body is not valid JSON.');
      case 'encoding.unsupported':
      case 'charset.unsupported':
        return new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported request encoding.');
      default:
        return new AppError(400, 'BAD_REQUEST', 'The request could not be processed.');
    }
  }

  return new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
}

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const appError = toAppError(err);

  if (appError.status >= 500) {
    // Log only the error type and stack; never request bodies or headers.
    const e = err instanceof Error ? err : new Error('Non-error thrown');
    req.log?.error({ err: { type: e.name, stack: e.stack } }, 'request failed');
  }

  const body: ApiErrorBody = {
    error: {
      code: appError.code,
      message: appError.message,
      requestId: String(req.id ?? ''),
      ...(appError.details ? { details: appError.details } : {}),
    },
  };
  res.status(appError.status).json(body);
};
