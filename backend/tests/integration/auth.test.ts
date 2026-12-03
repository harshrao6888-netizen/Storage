import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { LOGIN_STATE_COOKIE, SESSION_COOKIE } from '../../src/utils/cookies.ts';
import { sha256Hex } from '../../src/utils/crypto.ts';
import { APP_ORIGIN, buildTestApp, COGNITO_DOMAIN, signIn, USER_A } from '../helpers.ts';
import { createRealVerifier, fakeTokenEndpoint, idTokenClaims, signJwt } from '../jwt.ts';

const CODE = 'synthetic-authorization-code-0001';

function cookieFrom(setCookie: string[] | string | undefined, name: string) {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return list.find((c) => c.startsWith(`${name}=`));
}

/** App wired with a real JWT verifier and a fake token endpoint that echoes the login nonce. */
function loginApp(claims: Record<string, unknown> = {}) {
  let nonce = '';
  const endpoint = fakeTokenEndpoint(() => signJwt(idTokenClaims({ nonce, ...claims })));
  const built = buildTestApp({}, { verifier: createRealVerifier(), fetchFn: endpoint.fetchFn });
  const startLogin = async (returnTo = '/photos') => {
    const res = await request(built.app).get('/api/v1/auth/login').query({ returnTo });
    const url = new URL(String(res.headers.location));
    nonce = url.searchParams.get('nonce') ?? '';
    const stateCookie = cookieFrom(res.headers['set-cookie'], LOGIN_STATE_COOKIE)!.split(';')[0]!;
    return { res, state: url.searchParams.get('state')!, stateCookie };
  };
  return { ...built, startLogin, endpoint };
}

describe('GET /auth/login', () => {
  it('redirects to Cognito managed login and sets a hardened single-use state cookie', async () => {
    const { startLogin } = loginApp();
    const { res } = await startLogin();
    expect(res.status).toBe(302);
    expect(String(res.headers.location).startsWith(`${COGNITO_DOMAIN}/oauth2/authorize?`)).toBe(
      true,
    );
    const c = cookieFrom(res.headers['set-cookie'], LOGIN_STATE_COOKIE)!;
    expect(c).toMatch(/; HttpOnly/);
    expect(c).toMatch(/; Secure/);
    expect(c).toMatch(/; SameSite=Lax/);
    expect(c).toMatch(/; Path=\//);
    expect(c).not.toMatch(/Domain=/i);
    expect(c).toMatch(/Max-Age=600/);
    expect(res.headers['cache-control']).toBe('no-store, private');
  });
});

describe('GET /auth/callback', () => {
  it('completes login: creates a session, sets the session cookie and redirects to returnTo', async () => {
    const { app, startLogin, stores } = loginApp();
    const { state, stateCookie } = await startLogin('/videos');
    const res = await request(app)
      .get('/api/v1/auth/callback')
      .query({ code: CODE, state })
      .set('Cookie', stateCookie);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${APP_ORIGIN}/videos`);
    const sid = cookieFrom(res.headers['set-cookie'], SESSION_COOKIE)!;
    expect(sid).toMatch(/^__Host-pd_sid=[A-Za-z0-9_-]{43};/);
    expect(sid).toMatch(/HttpOnly/);
    expect(sid).toMatch(/Secure/);
    expect(sid).toMatch(/SameSite=Lax/);
    expect(sid).toMatch(/Max-Age=43200/);
    // State cookie is cleared (single use).
    expect(cookieFrom(res.headers['set-cookie'], LOGIN_STATE_COOKIE)).toMatch(
      /Expires=Thu, 01 Jan 1970/,
    );

    const rawId = sid.split(';')[0]!.split('=')[1]!;
    expect(stores.sessions.items.has(sha256Hex(rawId))).toBe(true);
    expect(stores.users.profiles.get(USER_A)?.storageLimitBytes).toBe(100 * 1024 ** 3);
    expect(stores.audit.events).toContainEqual({
      userId: USER_A,
      action: 'LOGIN',
      resourceId: '-',
      result: 'SUCCESS',
    });
  });

  it('rejects a callback without the matching state cookie (login CSRF)', async () => {
    const { app, startLogin, stores } = loginApp();
    const { state } = await startLogin();
    const res = await request(app).get('/api/v1/auth/callback').query({ code: CODE, state });
    expect(res.headers.location).toBe(`${APP_ORIGIN}/login?error=login_failed`);
    expect(cookieFrom(res.headers['set-cookie'], SESSION_COOKIE)).toBeUndefined();
    expect(stores.sessions.items.size).toBe(0);
  });

  it('cannot be replayed with the same state cookie after it was consumed... by a different state', async () => {
    const { app, startLogin } = loginApp();
    const a = await startLogin();
    const b = await startLogin();
    const res = await request(app)
      .get('/api/v1/auth/callback')
      .query({ code: CODE, state: a.state })
      .set('Cookie', b.stateCookie);
    expect(res.headers.location).toBe(`${APP_ORIGIN}/login?error=login_failed`);
  });

  it('maps a Cognito access_denied error and never reflects provider error text', async () => {
    const { app } = loginApp();
    const res = await request(app)
      .get('/api/v1/auth/callback')
      .query({ error: 'access_denied', error_description: '<script>alert(1)</script>' });
    expect(res.headers.location).toBe(`${APP_ORIGIN}/login?error=access_denied`);
  });

  it('rejects tokens for another app client', async () => {
    const { app, startLogin } = loginApp({ aud: 'some-other-client' });
    const { state, stateCookie } = await startLogin();
    const res = await request(app)
      .get('/api/v1/auth/callback')
      .query({ code: CODE, state })
      .set('Cookie', stateCookie);
    expect(res.headers.location).toBe(`${APP_ORIGIN}/login?error=login_failed`);
    expect(cookieFrom(res.headers['set-cookie'], SESSION_COOKIE)).toBeUndefined();
  });

  it('rotates the session on login (session fixation)', async () => {
    const { app, startLogin, services, stores } = loginApp();
    const planted = await signIn(services, USER_A);
    const { state, stateCookie } = await startLogin();
    const res = await request(app)
      .get('/api/v1/auth/callback')
      .query({ code: CODE, state })
      .set('Cookie', `${stateCookie}; ${planted.cookie}`);
    const fresh = cookieFrom(res.headers['set-cookie'], SESSION_COOKIE)!.split(';')[0]!;
    expect(fresh).not.toBe(planted.cookie);
    expect(stores.sessions.items.has(sha256Hex(planted.sessionId))).toBe(false);
  });

  it('does not log the authorization code, state or tokens', async () => {
    const { app, startLogin, logLines } = loginApp();
    const { state, stateCookie } = await startLogin();
    await request(app)
      .get('/api/v1/auth/callback')
      .query({ code: CODE, state })
      .set('Cookie', stateCookie);
    const out = logLines.join('');
    expect(out).toContain('/api/v1/auth/callback');
    expect(out).not.toContain(CODE);
    expect(out).not.toContain(state);
    expect(out).not.toContain('eyJ'); // JWT prefix
  });
});

describe('GET /auth/session', () => {
  it('returns 401 when signed out', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/auth/session');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('restores the session with a CSRF token and expiry, without exposing ids or tokens', async () => {
    const { app, services } = buildTestApp();
    const s = await signIn(services, USER_A, 'owner@example.com');
    const res = await request(app).get('/api/v1/auth/session').set('Cookie', s.cookie);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      user: { email: 'owner@example.com' },
      csrfToken: s.csrfToken,
      idleTimeoutSeconds: 3600,
    });
    expect(new Date(res.body.data.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(JSON.stringify(res.body)).not.toContain(s.sessionId);
    expect(res.headers['cache-control']).toBe('no-store, private');
  });

  it('expires idle sessions and clears the cookie', async () => {
    let t = Date.now();
    const { app, services } = buildTestApp({}, { now: () => t });
    const s = await signIn(services, USER_A);
    t += 61 * 60_000;
    const res = await request(app).get('/api/v1/auth/session').set('Cookie', s.cookie);
    expect(res.status).toBe(401);
    expect(cookieFrom(res.headers['set-cookie'], SESSION_COOKIE)).toMatch(
      /Expires=Thu, 01 Jan 1970/,
    );
  });

  it('rejects forged session cookies', async () => {
    const { app } = buildTestApp();
    for (const v of ['A'.repeat(43), 'x', '../../etc/passwd', `${'a'.repeat(43)}; other=1`]) {
      const res = await request(app)
        .get('/api/v1/auth/session')
        .set('Cookie', `${SESSION_COOKIE}=${v}`);
      expect(res.status).toBe(401);
    }
  });
});

describe('POST /auth/logout', () => {
  it('requires the CSRF token and a matching Origin', async () => {
    const { app, services } = buildTestApp();
    const s = await signIn(services, USER_A);
    const noToken = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', s.cookie)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(noToken.status).toBe(403);
    const badOrigin = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', s.cookie)
      .set('Origin', 'https://evil.example')
      .set('X-CSRF-Token', s.csrfToken)
      .send({});
    expect(badOrigin.status).toBe(403);
    const noOrigin = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', s.cookie)
      .set('X-CSRF-Token', s.csrfToken)
      .send({});
    expect(noOrigin.status).toBe(403);
    const otherSessionsToken = (await signIn(services, USER_A)).csrfToken;
    const wrongToken = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', s.cookie)
      .set('Origin', APP_ORIGIN)
      .set('X-CSRF-Token', otherSessionsToken)
      .send({});
    expect(wrongToken.status).toBe(403);
    // Session still valid after the rejected attempts.
    expect((await request(app).get('/api/v1/auth/session').set('Cookie', s.cookie)).status).toBe(
      200,
    );
  });

  it('revokes the session server-side, clears the cookie and returns the Cognito logout URL', async () => {
    const { app, services, stores } = buildTestApp();
    const s = await signIn(services, USER_A);
    const res = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', s.cookie)
      .set('Origin', APP_ORIGIN)
      .set('X-CSRF-Token', s.csrfToken)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.logoutUrl.startsWith(`${COGNITO_DOMAIN}/logout?`)).toBe(true);
    expect(cookieFrom(res.headers['set-cookie'], SESSION_COOKIE)).toMatch(
      /Expires=Thu, 01 Jan 1970/,
    );
    expect(stores.sessions.items.size).toBe(0);
    // The old cookie no longer works (e.g. if it was stolen).
    expect((await request(app).get('/api/v1/auth/session').set('Cookie', s.cookie)).status).toBe(
      401,
    );
    expect(stores.audit.events.map((e) => e.action)).toContain('LOGOUT');
  });
});

describe('auth rate limiting', () => {
  it('limits login attempts', async () => {
    const { app } = buildTestApp();
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await request(app).get('/api/v1/auth/login')).status;
    expect(last).toBe(429);
  });
});
