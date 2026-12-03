import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/utils/errors.ts';
import { buildTestApp, signIn, USER_A } from '../helpers.ts';

describe('GET /api/v1/health', () => {
  it('returns only a minimal status payload', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { status: 'ok' } });
  });

  it('does not reveal configuration or infrastructure details', async () => {
    const { app, config } = buildTestApp();
    const res = await request(app).get('/api/v1/health');
    const raw = JSON.stringify(res.body) + JSON.stringify(res.headers);
    expect(raw).not.toContain(config.s3.bucketName);
    expect(raw).not.toContain(config.aws.region);
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('security headers', () => {
  it('sets a deny-all CSP, nosniff, frame protections and no-store caching on API responses', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cache-control']).toBe('no-store, private');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('enables HSTS only in production', async () => {
    const dev = buildTestApp();
    expect(
      (await request(dev.app).get('/api/v1/health')).headers['strict-transport-security'],
    ).toBeUndefined();

    const prod = buildTestApp({
      NODE_ENV: 'production',
      CORS_ALLOWED_ORIGINS: 'https://drive.example.com',
    }).app;
    expect(
      (await request(prod).get('/api/v1/health')).headers['strict-transport-security'],
    ).toContain('max-age=31536000');
  });

  it('ignores client-supplied request ids', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/health').set('X-Request-Id', 'attacker-chosen');
    expect(res.headers['x-request-id']).not.toBe('attacker-chosen');
  });
});

describe('CORS allowlist', () => {
  it('allows the configured origin with credentials', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not grant CORS to unknown origins', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('never responds with a wildcard origin', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .options('/api/v1/health')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'DELETE');
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
  });
});

describe('error handling', () => {
  it('answers unknown routes with 401 to anonymous callers (no route enumeration)', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('returns a JSON 404 envelope for unknown routes when authenticated', async () => {
    const { app, services } = buildTestApp();
    const { cookie } = await signIn(services, USER_A);
    const res = await request(app).get('/api/v1/does-not-exist').set('Cookie', cookie);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rejects malformed JSON with 400 without echoing the input', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"bad": SECRET_PAYLOAD');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(JSON.stringify(res.body)).not.toContain('SECRET_PAYLOAD');
  });

  it('rejects oversized JSON bodies with 413', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ blob: 'x'.repeat(64 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('hides internal error details and stack traces from clients', async () => {
    const res = await request(appWithThrowingRoutes()).get('/api/v1/boom');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain('synthetic-internal-detail');
    expect(raw).not.toContain('stack');
  });

  it('passes through safe AppError messages and status codes', async () => {
    const res = await request(appWithThrowingRoutes()).get('/api/v1/conflict');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'CONFLICT', message: 'Already exists' });
  });
});

describe('rate limiting', () => {
  it('returns 429 with the standard envelope once the limit is exceeded', async () => {
    const { app } = buildTestApp({ RATE_LIMIT_MAX: '3' });
    for (let i = 0; i < 3; i++) {
      expect((await request(app).get('/api/v1/health')).status).toBe(200);
    }
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('query parsing', () => {
  it('uses the simple query parser (no nested objects)', async () => {
    const { app } = buildTestApp();
    expect(app.get('query parser')).toBe('simple');
  });
});

describe('access logging', () => {
  it('logs path without query string, headers or cookies', async () => {
    const { app, logLines: lines } = buildTestApp();
    await request(app)
      .get('/api/v1/nope?token=synthetic-query-secret')
      .set('Cookie', 'sid=synthetic-cookie-secret')
      .set('Authorization', 'Bearer synthetic-bearer-secret');
    const out = lines.join('');
    expect(out).toContain('/api/v1/nope');
    expect(out).not.toContain('synthetic-query-secret');
    expect(out).not.toContain('synthetic-cookie-secret');
    expect(out).not.toContain('synthetic-bearer-secret');
  });
});

/** App with test-only routes that throw, so errors flow through the real middleware chain. */
function appWithThrowingRoutes() {
  const router = express.Router();
  router.get('/boom', () => {
    throw new Error('db password=synthetic-internal-detail at /srv/app.ts:42');
  });
  router.get('/conflict', () => {
    throw new AppError(409, 'CONFLICT', 'Already exists');
  });
  return buildTestApp({}, { apiRouter: router, logLevel: 'silent' }).app;
}
