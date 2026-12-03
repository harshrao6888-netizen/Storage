import type { Request, RequestHandler } from 'express';
import type { AuthConfig } from '../config/auth.ts';
import type { AuthContext, SessionService } from '../services/sessionService.ts';
import { baseCookieOptions, readCookie, SESSION_COOKIE } from '../utils/cookies.ts';
import { safeEqual } from '../utils/crypto.ts';
import { AppError } from '../utils/errors.ts';

/**
 * Requires a valid server-side session. The resulting identity is the ONLY source of userId for
 * downstream handlers; ids in params/body/query are never treated as identity.
 */
export function requireAuth(sessions: SessionService): RequestHandler {
  return async (req, res, next) => {
    const sessionId = readCookie(req, SESSION_COOKIE);
    const auth = await sessions.resolve(sessionId);
    if (!auth) {
      if (sessionId !== undefined) res.clearCookie(SESSION_COOKIE, baseCookieOptions);
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required.'));
      return;
    }
    req.auth = auth;
    next();
  };
}

/** Returns the verified identity or throws 401 (guards against a missing middleware). */
export function getAuth(req: Request): AuthContext {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.');
  return req.auth;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for cookie-authenticated state-changing requests:
 *  1. Origin header must exactly equal the app origin (browsers always send it on POST/PATCH/DELETE).
 *  2. X-CSRF-Token must equal HMAC(csrfKey, sessionId) (constant-time comparison).
 * SameSite=Lax on the session cookie is a third, independent layer.
 */
export function requireCsrf(sessions: SessionService, authConfig: AuthConfig): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    const origin = req.get('origin');
    const token = req.get('x-csrf-token');
    const auth = req.auth;
    const valid =
      origin === authConfig.appOrigin &&
      auth !== undefined &&
      typeof token === 'string' &&
      token.length > 0 &&
      token.length <= 128 &&
      safeEqual(token, sessions.csrfTokenFor(auth.sessionId));
    if (!valid) {
      req.log?.warn({ event: 'csrf_rejected' }, 'CSRF validation failed');
      next(new AppError(403, 'FORBIDDEN', 'Request verification failed.'));
      return;
    }
    next();
  };
}
