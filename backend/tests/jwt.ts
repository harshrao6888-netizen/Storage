import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { IdTokenVerifier } from '../src/services/authService.ts';
import { CLIENT_ID, USER_POOL_ID } from './helpers.ts';

/**
 * Locally generated RSA key + a REAL aws-jwt-verify CognitoJwtVerifier primed with the matching
 * JWKS (no network). Lets tests exercise genuine signature / iss / aud / token_use / exp checks.
 */

export const ISSUER = `https://cognito-idp.us-east-1.amazonaws.com/${USER_POOL_ID}`;
const KID = 'synthetic-test-key-1';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const { privateKey: attackerKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const b64url = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');

export function signJwt(
  payload: Record<string, unknown>,
  opts: { key?: KeyObject; header?: Record<string, unknown> } = {},
): string {
  const header = { alg: 'RS256', kid: KID, typ: 'JWT', ...opts.header };
  const data = `${b64url(header)}.${b64url(payload)}`;
  const sig = sign('sha256', Buffer.from(data), opts.key ?? privateKey).toString('base64url');
  return `${data}.${sig}`;
}

export { attackerKey };

export function idTokenClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub: '8f3c1b2a-1111-4c2d-9e3f-0123456789ab',
    iss: ISSUER,
    aud: CLIENT_ID,
    token_use: 'id',
    auth_time: now,
    iat: now,
    exp: now + 900,
    email: 'owner@example.com',
    email_verified: true,
    ...overrides,
  };
}

export function createRealVerifier(): IdTokenVerifier {
  const verifier = CognitoJwtVerifier.create({
    userPoolId: USER_POOL_ID,
    tokenUse: 'id',
    clientId: CLIENT_ID,
  });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };
  verifier.cacheJwks({ keys: [jwk] } as unknown as Parameters<typeof verifier.cacheJwks>[0]);
  return { verify: async (t) => (await verifier.verify(t)) as Record<string, unknown> };
}

/** Fake Cognito token endpoint returning the given id_token; records requests. */
export function fakeTokenEndpoint(idToken: string | (() => string), status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const token = typeof idToken === 'function' ? idToken() : idToken;
    return new Response(
      JSON.stringify({ id_token: token, access_token: 'synthetic-access', token_type: 'Bearer' }),
      { status, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;
  return { fetchFn, calls };
}
