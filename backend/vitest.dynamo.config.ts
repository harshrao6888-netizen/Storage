import { defineConfig } from 'vitest/config';

/**
 * Repository tests against DynamoDB Local (no AWS account involved):
 *   docker run -d --rm --name pdrive-ddb-local -p 127.0.0.1:8000:8000 \
 *     amazon/dynamodb-local -jar DynamoDBLocal.jar -inMemory -sharedDb
 *   npm run test:dynamo
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/dynamo/**/*.test.ts'],
    testTimeout: 30_000,
    env: {
      NODE_ENV: 'test',
      DYNAMODB_ENDPOINT: process.env.DYNAMODB_ENDPOINT ?? 'http://127.0.0.1:8000',
      // Dummy credentials for the local emulator only (it ignores them).
      AWS_ACCESS_KEY_ID: 'local',
      AWS_SECRET_ACCESS_KEY: 'local',
      AWS_REGION: 'us-east-1',
    },
  },
});
