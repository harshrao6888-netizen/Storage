import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.ts';

const base = { AWS_REGION: 'ap-south-1', S3_BUCKET_NAME: 'my-drive-bucket' };

describe('loadConfig', () => {
  it('applies safe defaults (localhost bind, port 5000, localhost CORS)', () => {
    const c = loadConfig({ ...base });
    expect(c.host).toBe('127.0.0.1');
    expect(c.port).toBe(5000);
    expect(c.cors.allowedOrigins).toEqual(['http://localhost:5173']);
    expect(c.s3.keyPrefix).toBe('');
    expect(c.trustProxy).toBe(0);
  });

  it('fails when required AWS settings are missing', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    try {
      loadConfig({});
    } catch (e) {
      const issues = (e as ConfigError).issues.join('\n');
      expect(issues).toContain('AWS_REGION');
      expect(issues).toContain('S3_BUCKET_NAME');
    }
  });

  it('rejects invalid bucket names and regions', () => {
    expect(() => loadConfig({ ...base, S3_BUCKET_NAME: 'Bad_Bucket' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, AWS_REGION: 'mars-1' })).toThrow(ConfigError);
  });

  it('never stores AWS credential values in the config object', () => {
    const fakeKeyId = 'AKIAFAKEFAKEFAKE0000';
    const fakeSecret = 'synthetic/not-a-real-secret/value0000000';
    const c = loadConfig({
      ...base,
      AWS_ACCESS_KEY_ID: fakeKeyId,
      AWS_SECRET_ACCESS_KEY: fakeSecret,
    });
    const serialized = JSON.stringify(c);
    expect(serialized).not.toContain(fakeKeyId);
    expect(serialized).not.toContain(fakeSecret);
    expect(c.aws.usesStaticCredentials).toBe(true);
  });

  it('does not echo invalid values in error messages', () => {
    const secretLooking = 'not-a-port-SECRETVALUE';
    try {
      loadConfig({ ...base, PORT: secretLooking });
      expect.fail('should throw');
    } catch (e) {
      expect((e as Error).message).not.toContain(secretLooking);
    }
  });

  it('rejects wildcard CORS origins', () => {
    expect(() => loadConfig({ ...base, CORS_ALLOWED_ORIGINS: '*' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, CORS_ALLOWED_ORIGINS: 'https://*.example.com' })).toThrow(
      ConfigError,
    );
    expect(() =>
      loadConfig({ ...base, CORS_ALLOWED_ORIGINS: 'https://a.example.com/path' }),
    ).toThrow(ConfigError);
  });

  it('requires https origins in production', () => {
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        CORS_ALLOWED_ORIGINS: 'http://drive.example.com',
      }),
    ).toThrow(ConfigError);
    const c = loadConfig({
      ...base,
      NODE_ENV: 'production',
      CORS_ALLOWED_ORIGINS: 'https://drive.example.com',
    });
    expect(c.isProduction).toBe(true);
  });

  it('validates the S3 key prefix', () => {
    expect(loadConfig({ ...base, S3_KEY_PREFIX: 'dev/' }).s3.keyPrefix).toBe('dev/');
    for (const bad of ['../', '/dev/', 'dev', 'Dev/', 'a/b/']) {
      expect(() => loadConfig({ ...base, S3_KEY_PREFIX: bad })).toThrow(ConfigError);
    }
  });

  it('returns a frozen config', () => {
    const c = loadConfig({ ...base });
    expect(Object.isFrozen(c)).toBe(true);
  });
});
