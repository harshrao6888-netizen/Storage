import { readFileSync } from 'node:fs';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { APP_ORIGIN, buildTestApp, signIn, USER_A, USER_B } from '../helpers.ts';

/**
 * Every non-public route must reject anonymous callers. Phase 3+ routes are appended here as
 * they are implemented so the table stays exhaustive.
 */
const PROTECTED_ROUTES: [method: 'get' | 'post' | 'patch' | 'delete', path: string][] = [
  ['get', '/api/v1/auth/session'],
  ['post', '/api/v1/auth/logout'],
  ['get', '/api/v1/storage'],
  // Planned routes: still must not be reachable anonymously (they 401 before 404).
  ['get', '/api/v1/files'],
  ['get', '/api/v1/files/8f3c1b2a-1111-4c2d-9e3f-0123456789ab'],
  ['patch', '/api/v1/files/8f3c1b2a-1111-4c2d-9e3f-0123456789ab'],
  ['delete', '/api/v1/files/8f3c1b2a-1111-4c2d-9e3f-0123456789ab'],
  ['post', '/api/v1/uploads/initiate'],
  ['get', '/api/v1/folders'],
  ['get', '/api/v1/trash'],
  ['get', '/api/v1/search'],
  ['get', '/api/v1/recent'],
  ['get', '/api/v1/starred'],
  ['post', '/api/v1/folders'],
  ['get', '/api/v1/folders/ROOT/contents'],
  ['patch', '/api/v1/folders/8f3c1b2a-1111-4c2d-9e3f-0123456789ab'],
  ['delete', '/api/v1/folders/8f3c1b2a-1111-4c2d-9e3f-0123456789ab'],
  ['post', '/api/v1/trash/8f3c1b2a-1111-4c2d-9e3f-0123456789ab/restore'],
  ['delete', '/api/v1/trash/8f3c1b2a-1111-4c2d-9e3f-0123456789ab/permanent'],
];

describe('authentication enforcement', () => {
  it.each(PROTECTED_ROUTES)('%s %s → 401 without a session', async (method, path) => {
    const { app } = buildTestApp();
    const res = await request(app)[method](path).set('Origin', APP_ORIGIN).send({});
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('ignores bearer tokens and identity headers (session cookie is the only credential)', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .get('/api/v1/storage')
      .set('Authorization', 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.')
      .set('X-User-Id', USER_A);
    expect(res.status).toBe(401);
  });
});

describe('identity comes only from the session', () => {
  it('ignores userId supplied in query, headers and body', async () => {
    const { app, services, stores } = buildTestApp();
    await signIn(services, USER_A);
    stores.users.profiles.get(USER_A)!.storageUsedBytes = 777;
    const b = await signIn(services, USER_B);

    const res = await request(app)
      .get('/api/v1/storage')
      .query({ userId: USER_A })
      .set('Cookie', b.cookie)
      .set('X-User-Id', USER_A);
    expect(res.status).toBe(200);
    expect(res.body.data.usedBytes).toBe(0); // B's own profile, not A's
  });

  it('reports quota from the caller profile', async () => {
    const { app, services } = buildTestApp();
    const a = await signIn(services, USER_A);
    const res = await request(app).get('/api/v1/storage').set('Cookie', a.cookie);
    expect(res.body.data).toEqual({
      limitBytes: 100 * 1024 ** 3,
      usedBytes: 0,
      reservedBytes: 0,
      availableBytes: 100 * 1024 ** 3,
      breakdown: { photoBytes: 0, videoBytes: 0, documentBytes: 0, otherBytes: 0, trashBytes: 0 },
    });
  });
});

describe('Cognito infrastructure template', () => {
  const template = readFileSync(
    new URL('../../../infrastructure/cloudformation/personal-drive.yaml', import.meta.url),
    'utf8',
  );

  it('disables public self-registration', () => {
    expect(template).toMatch(/AllowAdminCreateUserOnly:\s*true/);
  });

  it('requires MFA (TOTP) and a strong password policy', () => {
    expect(template).toMatch(/MfaConfiguration:\s*'?ON'?/);
    expect(template).toMatch(/EnabledMfas:\s*\n\s*-\s*SOFTWARE_TOKEN_MFA/);
    expect(template).toMatch(/DeletionProtection:\s*ACTIVE/);
    expect(template).toMatch(/MinimumLength:\s*1[2-9]/);
  });

  it('uses only the authorization code flow with a client secret and prevents user enumeration', () => {
    expect(template).toMatch(/AllowedOAuthFlows:\s*\n\s*-\s*code\s*\n/);
    expect(template).not.toMatch(/-\s*implicit/);
    expect(template).toMatch(/GenerateSecret:\s*true/);
    expect(template).toMatch(/PreventUserExistenceErrors:\s*ENABLED/);
  });

  it('grants no destructive or wildcard permissions', () => {
    expect(template).not.toMatch(/DeleteObjectVersion/);
    expect(template).not.toMatch(/dynamodb:\*|s3:\*|"\*"\s*$/m);
    expect(template).not.toMatch(/dynamodb:Scan/);
    expect(template).not.toMatch(/DeleteTable/);
  });
});
