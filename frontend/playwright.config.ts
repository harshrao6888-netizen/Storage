import { defineConfig } from '@playwright/test'

/**
 * End-to-end tests against a production-like stack, entirely local and synthetic:
 *  - DynamoDB Local (Docker),
 *  - the backend E2E harness (real app + real repositories; fake S3 + fake Cognito, test-only),
 *  - the PRODUCTION web image (nginx, real CSP/headers) in local-HTTP mode.
 *
 *   npm run e2e        (builds the web image first)
 */
const DDB = 'http://127.0.0.1:8000'

export default defineConfig({
  testDir: './e2e',
  globalTeardown: './e2e/cleanup.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:8080',
    channel: 'chrome',
    headless: true,
    acceptDownloads: true,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `docker run --rm --name pd-e2e-ddb -p 127.0.0.1:8000:8000 amazon/dynamodb-local:latest -jar DynamoDBLocal.jar -inMemory -sharedDb`,
      url: DDB,
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: 'node ../backend/tests/e2e/harness.ts',
      url: 'http://127.0.0.1:5055/api/v1/health',
      env: {
        DYNAMODB_ENDPOINT: DDB,
        // Dummy credentials for DynamoDB Local only (it ignores them).
        AWS_ACCESS_KEY_ID: 'local',
        AWS_SECRET_ACCESS_KEY: 'local',
        E2E_APP_ORIGIN: 'http://localhost:8080',
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command:
        'docker run --rm --name pd-e2e-web --network host --read-only --cap-drop ALL --tmpfs /tmp --tmpfs /etc/nginx/conf.d:uid=101,gid=101 -e NGINX_ENVSUBST_TEMPLATE_DIR=/etc/nginx/templates-http -e API_UPSTREAM=127.0.0.1:5055 -e S3_ORIGIN=http://127.0.0.1:5056 personal-drive-web:local',
      url: 'http://localhost:8080/',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
})
