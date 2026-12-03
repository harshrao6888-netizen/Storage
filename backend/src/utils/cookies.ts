import { parseCookie } from 'cookie';
import type { CookieOptions, Request } from 'express';

/**
 * `__Host-` prefix: browsers only accept the cookie if it is Secure, has Path=/ and no Domain,
 * so it cannot be set or overwritten by a sibling subdomain or over plain HTTP.
 * (Browsers treat http://localhost as a secure context, so this works in local development.)
 */
export const SESSION_COOKIE = '__Host-pd_sid';
export const LOGIN_STATE_COOKIE = '__Host-pd_login';

/**
 * SameSite=Lax (not Strict) is required: the OAuth callback is a top-level cross-site navigation
 * from the Cognito domain, and Strict cookies would not be sent with it. CSRF on state-changing
 * requests is handled separately by the CSRF token + Origin check.
 */
export const baseCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
};

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header || header.length > 8192) return undefined;
  try {
    return parseCookie(header)[name];
  } catch {
    return undefined;
  }
}
