import { Router, type Request, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AppServices } from '../services/index.ts';
import { LOGIN_STATE_TTL_MS, LoginError } from '../services/authService.ts';
import { getAuth, requireAuth, requireCsrf } from '../middlewares/authenticate.ts';
import { recordAudit } from '../services/audit.ts';
import type { ApiErrorBody, ApiSuccessBody } from '../types/api.ts';
import {
  baseCookieOptions,
  LOGIN_STATE_COOKIE,
  readCookie,
  SESSION_COOKIE,
} from '../utils/cookies.ts';

export interface SessionInfo {
  user: { email: string | null };
  csrfToken: string;
  expiresAt: string;
  idleTimeoutSeconds: number;
}

/** Stricter limiter for login endpoints (brute-force / flooding of the IdP round trip). */
function authRateLimit(): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req: Request, res) => {
      const body: ApiErrorBody = {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many sign-in attempts. Please wait and try again.',
          requestId: String(req.id ?? ''),
        },
      };
      res.status(429).json(body);
    },
  });
}

export function createAuthRouter(services: AppServices): Router {
  const { authConfig, authService, sessions, users, audit } = services;
  const router = Router();
  const limiter = authRateLimit();

  // Full-page navigation from the SPA. Starts Authorization Code + PKCE.
  router.get('/login', limiter, (req, res) => {
    const { authorizeUrl, stateCookie } = authService.beginLogin(req.query.returnTo);
    res.cookie(LOGIN_STATE_COOKIE, stateCookie, {
      ...baseCookieOptions,
      maxAge: LOGIN_STATE_TTL_MS,
    });
    res.redirect(302, authorizeUrl);
  });

  // Cognito redirects here with ?code&state (or ?error).
  router.get('/callback', limiter, async (req, res) => {
    const stateCookie = readCookie(req, LOGIN_STATE_COOKIE);
    res.clearCookie(LOGIN_STATE_COOKIE, baseCookieOptions); // single use

    const fail = (error: 'login_failed' | 'access_denied') =>
      res.redirect(302, `${authConfig.appOrigin}/login?error=${error}`);

    let identity;
    try {
      identity = await authService.completeLogin(req.query, stateCookie);
    } catch (err) {
      if (err instanceof LoginError) {
        req.log?.warn({ event: 'login_failed', reason: err.reason }, 'login failed');
        fail(
          err.reason === 'not_allowed' || err.reason === 'access_denied'
            ? 'access_denied'
            : 'login_failed',
        );
        return;
      }
      throw err;
    }

    try {
      // Session fixation defence: always a fresh id; any pre-existing session is destroyed.
      await sessions.destroy(readCookie(req, SESSION_COOKIE));
      await users.ensureProfile(
        identity.userId,
        identity.email,
        authConfig.defaultStorageLimitBytes,
      );
      const { sessionId } = await sessions.create(identity.userId, identity.email);
      res.cookie(SESSION_COOKIE, sessionId, {
        ...baseCookieOptions,
        maxAge: authConfig.sessionAbsoluteMs,
      });
    } catch (err) {
      req.log?.error({ err: { type: (err as Error)?.name } }, 'session creation failed');
      fail('login_failed');
      return;
    }
    await recordAudit(audit, req, {
      userId: identity.userId,
      action: 'LOGIN',
      resourceId: '-',
      result: 'SUCCESS',
    });
    req.log?.info({ event: 'login_succeeded' }, 'login succeeded');
    res.redirect(302, `${authConfig.appOrigin}${identity.returnTo}`);
  });

  // Session restoration: the SPA calls this on load. 401 when signed out.
  router.get('/session', requireAuth(sessions), (req, res) => {
    const auth = getAuth(req);
    const body: ApiSuccessBody<SessionInfo> = {
      data: {
        user: { email: auth.email },
        csrfToken: sessions.csrfTokenFor(auth.sessionId),
        expiresAt: new Date(auth.absoluteExpiresAt).toISOString(),
        idleTimeoutSeconds: sessions.idleTimeoutSeconds,
      },
    };
    res.json(body);
  });

  router.post(
    '/logout',
    requireAuth(sessions),
    requireCsrf(sessions, authConfig),
    async (req, res) => {
      const auth = getAuth(req);
      await sessions.destroy(auth.sessionId);
      res.clearCookie(SESSION_COOKIE, baseCookieOptions);
      await recordAudit(audit, req, {
        userId: auth.userId,
        action: 'LOGOUT',
        resourceId: '-',
        result: 'SUCCESS',
      });
      const body: ApiSuccessBody<{ logoutUrl: string }> = {
        data: { logoutUrl: authService.logoutUrl() },
      };
      res.json(body);
    },
  );

  return router;
}
