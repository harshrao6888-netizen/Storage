import cors from 'cors';
import helmet from 'helmet';
import type { RequestHandler } from 'express';
import type { AppConfig } from '../config/env.ts';
import { AppError } from '../utils/errors.ts';

/**
 * Security headers for a JSON-only API. The API never serves HTML, so the CSP denies
 * everything. The SPA's own CSP is set by the frontend host (Vite dev / Nginx in production).
 */
export function securityHeaders(config: AppConfig): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
    // HSTS only matters over HTTPS; Nginx terminates TLS in production.
    strictTransportSecurity: config.isProduction
      ? { maxAge: 31_536_000, includeSubDomains: true }
      : false,
  });
}

/** Authenticated API responses must never be stored by browsers, proxies or service workers. */
export const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Pragma', 'no-cache');
  next();
};

/**
 * Strict CORS allowlist. Requests from origins not on the list receive no CORS headers, so
 * browsers block them from reading responses. Credentials are allowed only for listed origins.
 */
export function corsPolicy(config: AppConfig): RequestHandler {
  const allowed = new Set(config.cors.allowedOrigins);
  return cors({
    origin: (origin, callback) => {
      // No Origin header: same-origin navigation or non-browser client. Allowed here;
      // state-changing routes add CSRF + Origin checks in Phase 2.
      if (!origin) return callback(null, false);
      return callback(null, allowed.has(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });
}

/**
 * Fails a request with 503 if no response has started within `timeoutMs`.
 * Complements the Node server's own header/request timeouts.
 */
export function requestTimeout(timeoutMs: number): RequestHandler {
  return (_req, res, next) => {
    const timer = setTimeout(() => {
      if (!res.headersSent) {
        next(new AppError(503, 'REQUEST_TIMEOUT', 'The request took too long. Please retry.'));
      }
    }, timeoutMs);
    timer.unref();
    const clear = () => clearTimeout(timer);
    res.on('finish', clear);
    res.on('close', clear);
    next();
  };
}
