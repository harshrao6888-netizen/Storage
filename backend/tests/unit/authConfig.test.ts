import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { loadAuthConfig } from '../../src/config/auth.ts';
import { ConfigError } from '../../src/config/env.ts';
import { createLogger } from '../../src/utils/logger.ts';
import { memoryLogger, testAuthConfig } from '../helpers.ts';

const CLIENT_SECRET = 'synthetic-client-secret-not-real-0000';
const SESSION_SECRET = 'synthetic-session-secret-for-tests-only-0123456789';

describe('loadAuthConfig', () => {
  it('derives callback and logout URLs from APP_ORIGIN', () => {
    const c = testAuthConfig();
    expect(c.redirectUri).toBe('http://localhost:5173/api/v1/auth/callback');
    expect(c.logoutRedirectUri).toBe('http://localhost:5173/signed-out');
    expect(c.sessionIdleMs).toBe(60 * 60_000);
    expect(c.sessionAbsoluteMs).toBe(12 * 3_600_000);
    expect(c.defaultStorageLimitBytes).toBe(100 * 1024 ** 3);
  });

  it('keeps secrets out of serialization, inspection, spreading and logs', () => {
    const c = testAuthConfig();
    expect(c.clientSecret).toBe(CLIENT_SECRET);
    expect(c.stateKey).toHaveLength(32);
    expect(c.csrfKey).toHaveLength(32);
    expect(c.stateKey.equals(c.csrfKey)).toBe(false);

    const views = [JSON.stringify(c), inspect(c, { depth: 5 }), JSON.stringify({ ...c })];
    const { logger, lines } = memoryLogger();
    logger.info({ config: c }, 'config');
    views.push(lines.join(''));
    for (const v of views) {
      expect(v).not.toContain(CLIENT_SECRET);
      expect(v).not.toContain(SESSION_SECRET);
    }
    expect(createLogger).toBeTypeOf('function');
  });

  it('fails closed when auth settings are missing, naming variables but not values', () => {
    try {
      loadAuthConfig({ COGNITO_CLIENT_SECRET: 'short-SECRETVALUE' });
      expect.fail('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const msg = (e as Error).message;
      for (const name of [
        'COGNITO_USER_POOL_ID',
        'COGNITO_CLIENT_ID',
        'COGNITO_DOMAIN',
        'APP_ORIGIN',
        'SESSION_SECRET',
        'DYNAMODB_TABLE_NAME',
      ]) {
        expect(msg).toContain(name);
      }
      expect(msg).not.toContain('SECRETVALUE');
    }
  });

  it('rejects weak session secrets, non-https Cognito domains and URL paths', () => {
    expect(() => testAuthConfig({ SESSION_SECRET: 'too-short' })).toThrow(ConfigError);
    expect(() =>
      testAuthConfig({ COGNITO_DOMAIN: 'http://x.auth.us-east-1.amazoncognito.com' }),
    ).toThrow(ConfigError);
    expect(() => testAuthConfig({ APP_ORIGIN: 'http://localhost:5173/app' })).toThrow(ConfigError);
  });

  it('requires an https APP_ORIGIN in production', () => {
    expect(() => testAuthConfig({ NODE_ENV: 'production' })).toThrow(ConfigError);
    expect(
      testAuthConfig({ NODE_ENV: 'production', APP_ORIGIN: 'https://drive.example.com' }).appOrigin,
    ).toBe('https://drive.example.com');
  });

  it('parses the optional email allowlist (lowercased)', () => {
    expect(testAuthConfig().allowedEmails).toEqual([]);
    expect(
      testAuthConfig({ AUTH_ALLOWED_EMAILS: ' Owner@Example.com , b@example.com' }).allowedEmails,
    ).toEqual(['owner@example.com', 'b@example.com']);
    expect(() => testAuthConfig({ AUTH_ALLOWED_EMAILS: 'not-an-email' })).toThrow(ConfigError);
  });
});
