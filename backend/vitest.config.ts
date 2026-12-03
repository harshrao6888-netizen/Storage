import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/dynamo/**', 'node_modules/**'],
    // Tests never load the real .env; each test supplies synthetic config.
    env: {
      NODE_ENV: 'test',
      AWS_REGION: 'us-east-1',
      S3_BUCKET_NAME: 'synthetic-test-bucket',
      LOG_LEVEL: 'silent',
    },
    restoreMocks: true,
  },
});
