import { describe, expect, it } from 'vitest';
import { memoryLogger } from '../helpers.ts';

describe('logger redaction', () => {
  it('redacts credentials, tokens, presigned URLs and private file names', () => {
    const { logger, lines } = memoryLogger();
    const secrets = {
      AWS_SECRET_ACCESS_KEY: 'synthetic-secret-0001',
      secretAccessKey: 'synthetic-secret-0002',
      refreshToken: 'synthetic-token-0003',
      uploadUrl: 'https://bucket.s3.amazonaws.com/k?X-Amz-Signature=synthetic0004',
      originalName: 'synthetic-private-name-0005.jpg',
    };
    logger.info(
      { ...secrets, nested: { accessToken: 'synthetic-token-0006', url: 'synthetic-url-0007' } },
      'event',
    );

    const out = lines.join('');
    for (const v of [...Object.values(secrets), 'synthetic-token-0006', 'synthetic-url-0007']) {
      expect(out).not.toContain(v);
    }
    expect(out).toContain('[REDACTED]');
  });

  it('keeps non-sensitive fields', () => {
    const { logger, lines } = memoryLogger();
    logger.info({ statusCode: 200, fileId: 'abc' }, 'ok');
    expect(lines.join('')).toContain('"fileId":"abc"');
  });
});
