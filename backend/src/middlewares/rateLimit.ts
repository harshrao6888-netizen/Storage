import { rateLimit } from 'express-rate-limit';
import type { RequestHandler } from 'express';
import type { AppConfig } from '../config/env.ts';
import type { ApiErrorBody } from '../types/api.ts';

/**
 * In-memory rate limiter (suitable for a single backend instance).
 * A shared store (e.g. DynamoDB/Redis) is required if the API is ever scaled horizontally.
 */
export function apiRateLimit(config: AppConfig): RequestHandler {
  return rateLimit({
    windowMs: config.rateLimit.windowMs,
    limit: config.rateLimit.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => {
      const body: ApiErrorBody = {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please slow down and try again later.',
          requestId: String(req.id ?? ''),
        },
      };
      res.status(429).json(body);
    },
  });
}
