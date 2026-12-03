import { describe, expect, it } from 'vitest';
import {
  AuthService,
  LoginError,
  type LoginFailureReason,
} from '../../src/services/authService.ts';
import { sha256Base64Url, unseal } from '../../src/utils/crypto.ts';
import { CLIENT_ID, COGNITO_DOMAIN, testAuthConfig } from '../helpers.ts';
import {
  attackerKey,
  createRealVerifier,
  fakeTokenEndpoint,
  idTokenClaims,
  signJwt,
} from '../jwt.ts';

const config = testAuthConfig();

function service(
  idToken: string | ((nonce: string) => string),
  opts: { allow?: string; status?: number } = {},
) {
  const cfg = opts.allow ? testAuthConfig({ AUTH_ALLOWED_EMAILS: opts.allow }) : config;
  let nonce = '';
  const endpoint = fakeTokenEndpoint(
    () => (typeof idToken === 'function' ? idToken(nonce) : idToken),
    opts.status,
  );
  const svc = new AuthService(cfg, createRealVerifier(), endpoint.fetchFn);
  const begin = (returnTo: unknown = '/photos') => {
    const r = svc.beginLogin(returnTo);
    const url = new URL(r.authorizeUrl);
    nonce = url.searchParams.get('nonce') ?? '';
    return { ...r, url, state: url.searchParams.get('state') ?? '' };
  };
  return { svc, begin, calls: endpoint.calls };
}

async function expectReason(p: Promise<unknown>, reason: LoginFailureReason) {
  await expect(p).rejects.toBeInstanceOf(LoginError);
  await p.catch((e: LoginError) => expect(e.reason).toBe(reason));
}

describe('AuthService.sanitizeReturnTo (open-redirect protection)', () => {
  const svc = new AuthService(config, { verify: async () => ({}) });
  it.each([
    ['/photos', '/photos'],
    ['/drive?folder=x#top', '/drive?folder=x#top'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['https://evil.example/x', '/'],
    ['javascript:alert(1)', '/'],
    ['/api/v1/auth/logout', '/'],
    ['/ok\r\nSet-Cookie: x=y', '/'],
    ['', '/'],
    [['/a', '/b'], '/'],
    [undefined, '/'],
    ['/' + 'a'.repeat(600), '/'],
  ])('%j → %s', (input, expected) => {
    expect(svc.sanitizeReturnTo(input)).toBe(expected);
  });
});

describe('AuthService.beginLogin', () => {
  it('builds a PKCE S256 authorization request and seals state in the cookie', () => {
    const { begin } = service('unused');
    const { url, stateCookie, state } = begin('/videos');
    expect(url.origin).toBe(COGNITO_DOMAIN);
    expect(url.pathname).toBe('/oauth2/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:5173/api/v1/auth/callback');
    expect(url.searchParams.get('scope')).toBe('openid email');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.has('client_secret')).toBe(false);

    const saved = unseal<{ state: string; verifier: string; returnTo: string }>(
      config.stateKey,
      stateCookie,
    );
    expect(saved?.state).toBe(state);
    expect(saved?.returnTo).toBe('/videos');
    expect(url.searchParams.get('code_challenge')).toBe(sha256Base64Url(saved!.verifier));
    // The verifier never appears in the URL.
    expect(url.toString()).not.toContain(saved!.verifier);
  });
});

describe('AuthService.completeLogin', () => {
  const CODE = 'synthetic-authorization-code-0001';

  it('exchanges the code with PKCE + client auth and returns the verified identity', async () => {
    const { svc, begin, calls } = service((nonce) => signJwt(idTokenClaims({ nonce })));
    const { stateCookie, state } = begin('/photos');
    const id = await svc.completeLogin({ code: CODE, state }, stateCookie);
    expect(id).toEqual({
      userId: idTokenClaims().sub,
      email: 'owner@example.com',
      returnTo: '/photos',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${COGNITO_DOMAIN}/oauth2/token`);
    const body = new URLSearchParams(String(calls[0]!.init.body));
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe(CODE);
    expect(body.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(body.get('redirect_uri')).toBe(config.redirectUri);
    expect(new Headers(calls[0]!.init.headers).get('authorization')).toMatch(/^Basic /);
    expect(calls[0]!.init.redirect).toBe('error');
  });

  it('rejects a state mismatch, missing, tampered or reused-elsewhere state cookie', async () => {
    const { svc, begin } = service((nonce) => signJwt(idTokenClaims({ nonce })));
    const a = begin();
    const b = begin();
    await expectReason(
      svc.completeLogin({ code: CODE, state: a.state }, b.stateCookie),
      'invalid_state',
    );
    await expectReason(
      svc.completeLogin({ code: CODE, state: a.state }, undefined),
      'invalid_state',
    );
    await expectReason(
      svc.completeLogin({ code: CODE, state: a.state }, a.stateCookie.slice(0, -2) + 'AA'),
      'invalid_state',
    );
  });

  it('rejects malformed callback parameters before any network call', async () => {
    const { svc, begin, calls } = service('unused');
    const { stateCookie, state } = begin();
    await expectReason(
      svc.completeLogin({ code: ['a', 'b'], state }, stateCookie),
      'invalid_request',
    );
    await expectReason(
      svc.completeLogin({ code: 'x"><script>', state }, stateCookie),
      'invalid_request',
    );
    await expectReason(svc.completeLogin({ state }, stateCookie), 'invalid_request');
    expect(calls).toHaveLength(0);
  });

  it('maps provider errors', async () => {
    const { svc } = service('unused');
    await expectReason(svc.completeLogin({ error: 'access_denied' }, undefined), 'access_denied');
    await expectReason(svc.completeLogin({ error: 'server_error' }, undefined), 'provider_error');
  });

  it('fails when the token endpoint fails', async () => {
    const { svc, begin } = service('unused', { status: 400 });
    const { stateCookie, state } = begin();
    await expectReason(
      svc.completeLogin({ code: CODE, state }, stateCookie),
      'token_exchange_failed',
    );
  });

  const badTokens: [string, (nonce: string) => string][] = [
    [
      'expired token',
      (n) => signJwt(idTokenClaims({ nonce: n, exp: Math.floor(Date.now() / 1000) - 60 })),
    ],
    [
      'wrong issuer',
      (n) =>
        signJwt(
          idTokenClaims({
            nonce: n,
            iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Other',
          }),
        ),
    ],
    ['wrong audience', (n) => signJwt(idTokenClaims({ nonce: n, aud: 'another-client-id' }))],
    [
      'access token instead of id token',
      (n) => signJwt(idTokenClaims({ nonce: n, token_use: 'access' })),
    ],
    [
      'signature from another key',
      (n) => signJwt(idTokenClaims({ nonce: n }), { key: attackerKey }),
    ],
    [
      'alg none',
      (n) => {
        const t = signJwt(idTokenClaims({ nonce: n }), { header: { alg: 'none' } });
        return t.slice(0, t.lastIndexOf('.') + 1);
      },
    ],
    [
      'nonce mismatch (replayed token)',
      () => signJwt(idTokenClaims({ nonce: 'some-other-nonce-value' })),
    ],
    ['missing nonce', () => signJwt(idTokenClaims())],
    ['invalid subject', (n) => signJwt(idTokenClaims({ nonce: n, sub: '../admin' }))],
    ['garbage', () => 'not.a.jwt'],
  ];

  it.each(badTokens)('rejects %s', async (_name, make) => {
    const { svc, begin } = service(make);
    const { stateCookie, state } = begin();
    await expectReason(svc.completeLogin({ code: CODE, state }, stateCookie), 'invalid_token');
  });

  it('enforces the optional email allowlist (verified emails only)', async () => {
    const ok = service((n) => signJwt(idTokenClaims({ nonce: n })), { allow: 'owner@example.com' });
    let s = ok.begin();
    await expect(
      ok.svc.completeLogin({ code: CODE, state: s.state }, s.stateCookie),
    ).resolves.toBeTruthy();

    const other = service(
      (n) => signJwt(idTokenClaims({ nonce: n, email: 'intruder@example.com' })),
      { allow: 'owner@example.com' },
    );
    s = other.begin();
    await expectReason(
      other.svc.completeLogin({ code: CODE, state: s.state }, s.stateCookie),
      'not_allowed',
    );

    const unverified = service((n) => signJwt(idTokenClaims({ nonce: n, email_verified: false })), {
      allow: 'owner@example.com',
    });
    s = unverified.begin();
    await expectReason(
      unverified.svc.completeLogin({ code: CODE, state: s.state }, s.stateCookie),
      'not_allowed',
    );
  });

  it('builds the Cognito logout URL with the configured sign-out redirect', () => {
    const url = new URL(new AuthService(config, { verify: async () => ({}) }).logoutUrl());
    expect(url.origin + url.pathname).toBe(`${COGNITO_DOMAIN}/logout`);
    expect(url.searchParams.get('logout_uri')).toBe('http://localhost:5173/signed-out');
  });
});
