/**
 * END-TO-END TEST HARNESS — NEVER USED IN PRODUCTION.
 *
 * Lives under tests/ (excluded from the TypeScript build and from the Docker build context).
 * Runs the real Express app with the real services and DynamoDB repositories (on DynamoDB
 * Local), plus two local stand-ins on a second port:
 *   - a fake S3 that enforces presigned-POST key / exact size / SHA-256 and serves GETs;
 *   - a fake Cognito managed login (authorize → code, token endpoint, logout) whose ID tokens are
 *     signed with a local RSA key and verified by the REAL aws-jwt-verify verifier.
 *
 *   DYNAMODB_ENDPOINT=http://127.0.0.1:8000 node tests/e2e/harness.ts
 * Env: E2E_APP_ORIGIN (default http://localhost:8080), E2E_API_PORT (5055), E2E_FAKE_PORT (5056).
 */
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { createApp } from '../../src/app.ts';
import { loadAuthConfig } from '../../src/config/auth.ts';
import { loadConfig } from '../../src/config/env.ts';
import { DynamoAuditLog } from '../../src/repositories/auditRepository.ts';
import { DynamoMetadataStore } from '../../src/repositories/metadataRepository.ts';
import { DynamoSessionStore } from '../../src/repositories/sessionRepository.ts';
import { DynamoUploadStore } from '../../src/repositories/uploadRepository.ts';
import { DynamoUserStore } from '../../src/repositories/userRepository.ts';
import { AuthService } from '../../src/services/authService.ts';
import { DriveService } from '../../src/services/driveService.ts';
import { FileService } from '../../src/services/fileService.ts';
import type { AppServices } from '../../src/services/index.ts';
import type {
  ObjectStorage,
  PresignedPostRequest,
  PresignGetRequest,
  StoredObjectInfo,
} from '../../src/services/objectStorage.ts';
import { SessionService } from '../../src/services/sessionService.ts';
import { UploadService } from '../../src/services/uploadService.ts';
import { createLogger } from '../../src/utils/logger.ts';
import { createLocalTable } from '../dynamo/table.ts';

const APP_ORIGIN = process.env.E2E_APP_ORIGIN ?? 'http://localhost:8080';
const API_PORT = Number(process.env.E2E_API_PORT ?? 5055);
const FAKE_PORT = Number(process.env.E2E_FAKE_PORT ?? 5056);
const FAKE = `http://127.0.0.1:${FAKE_PORT}`;
const POOL_ID = 'us-east-1_E2eTestPool';
const CLIENT_ID = 'e2etestclient0000000000001';
const E2E_USER = { sub: '0e2e0e2e-1111-4222-8333-444455556666', email: 'e2e-owner@example.test' };

// ------------------------------------------------------------------ fake S3

interface StoredObject {
  bytes: Buffer;
  contentType: string;
  checksum: string;
}
const objects = new Map<string, StoredObject>();
const postGrants = new Map<string, PresignedPostRequest & { expires: number }>();
const getGrants = new Map<string, PresignGetRequest & { expires: number }>();

class FakeHttpStorage implements ObjectStorage {
  async presignPost(req: PresignedPostRequest) {
    const token = randomUUID();
    postGrants.set(token, { ...req, expires: Date.now() + req.expiresInSeconds * 1000 });
    return {
      url: `${FAKE}/s3/upload`,
      fields: {
        key: req.key,
        'Content-Type': req.contentType,
        'x-amz-checksum-sha256': req.checksumSha256,
        'x-fake-grant': token,
      },
    };
  }
  async head(key: string): Promise<StoredObjectInfo | null> {
    const o = objects.get(key);
    return o
      ? {
          sizeBytes: o.bytes.length,
          checksumSha256: o.checksum,
          serverSideEncryption: 'AES256',
          contentType: o.contentType,
        }
      : null;
  }
  async readHead(key: string, n: number) {
    return (objects.get(key)?.bytes ?? Buffer.alloc(0)).subarray(0, n);
  }
  async delete(key: string) {
    objects.delete(key);
  }
  async presignGet(req: PresignGetRequest) {
    const token = randomUUID();
    getGrants.set(token, { ...req, expires: Date.now() + req.expiresInSeconds * 1000 });
    return `${FAKE}/s3/object/${token}`;
  }
  // Multipart is covered by unit/integration tests and the real-bucket check; not used in E2E.
  createMultipart(): Promise<string> {
    return Promise.reject(new Error('multipart not supported by the E2E fake'));
  }
  presignPart(): never {
    throw new Error('multipart not supported by the E2E fake');
  }
  async listParts() {
    return null;
  }
  async completeMultipart() {}
  async abortMultipart() {}
}

// ------------------------------------------------------------------ fake Cognito

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'e2e-key';
const codes = new Map<string, string>(); // code → nonce
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(nonce: string) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: E2E_USER.sub,
    email: E2E_USER.email,
    email_verified: true,
    iss: `https://cognito-idp.us-east-1.amazonaws.com/${POOL_ID}`,
    aud: CLIENT_ID,
    token_use: 'id',
    auth_time: now,
    iat: now,
    exp: now + 600,
    nonce,
  };
  const data = `${b64({ alg: 'RS256', kid: KID, typ: 'JWT' })}.${b64(payload)}`;
  return `${data}.${sign('sha256', Buffer.from(data), privateKey).toString('base64url')}`;
}
const fakeTokenEndpoint = (async (_url: string | URL, init?: RequestInit) => {
  const code = new URLSearchParams(String(init?.body)).get('code') ?? '';
  const nonce = codes.get(code);
  codes.delete(code);
  if (!nonce) return new Response('{"error":"invalid_grant"}', { status: 400 });
  return Response.json({ id_token: idToken(nonce), access_token: 'unused', token_type: 'Bearer' });
}) as typeof fetch;

// ------------------------------------------------------------------ fake server

function cors(req: IncomingMessage, res: ServerResponse) {
  if (req.headers.origin === APP_ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', APP_ORIGIN);
    res.setHeader('Access-Control-Allow-Methods', 'POST, PUT, GET, HEAD');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, x-amz-checksum-sha256');
  }
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

const fake = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', FAKE);
  cors(req, res);
  try {
    if (req.method === 'OPTIONS') return void res.writeHead(204).end();

    // Fake Cognito managed login: auto-approves the synthetic E2E user.
    if (url.pathname === '/cognito/oauth2/authorize') {
      const p = url.searchParams;
      if (p.get('client_id') !== CLIENT_ID || p.get('code_challenge_method') !== 'S256') {
        return void res.writeHead(400).end('bad authorize request');
      }
      const code = randomUUID();
      codes.set(code, p.get('nonce') ?? '');
      const back = new URL(p.get('redirect_uri') ?? '');
      back.searchParams.set('code', code);
      back.searchParams.set('state', p.get('state') ?? '');
      return void res.writeHead(302, { Location: back.toString() }).end();
    }
    if (url.pathname === '/cognito/logout') {
      return void res
        .writeHead(302, { Location: url.searchParams.get('logout_uri') ?? APP_ORIGIN })
        .end();
    }

    // Fake S3 presigned POST: enforces the grant's key, exact size and SHA-256 like S3 does.
    if (url.pathname === '/s3/upload' && req.method === 'POST') {
      const body = await readBody(req);
      const form = await new Request(FAKE, {
        method: 'POST',
        headers: { 'content-type': String(req.headers['content-type']) },
        body: new Uint8Array(body),
      }).formData();
      const grant = postGrants.get(String(form.get('x-fake-grant')));
      const file = form.get('file');
      if (!grant || grant.expires < Date.now() || !(file instanceof Blob)) {
        return void res.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>');
      }
      const bytes = Buffer.from(await file.arrayBuffer());
      const checksum = createHash('sha256').update(bytes).digest('base64');
      if (form.get('key') !== grant.key || bytes.length !== grant.sizeBytes) {
        return void res.writeHead(400).end('<Error><Code>EntityTooLarge</Code></Error>');
      }
      if (checksum !== grant.checksumSha256) {
        return void res.writeHead(400).end('<Error><Code>BadDigest</Code></Error>');
      }
      objects.set(grant.key, { bytes, contentType: grant.contentType, checksum });
      return void res.writeHead(204).end();
    }

    // Fake S3 presigned GET.
    const m = /^\/s3\/object\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (m && (req.method === 'GET' || req.method === 'HEAD')) {
      const grant = getGrants.get(m[1]!);
      const obj = grant && grant.expires >= Date.now() ? objects.get(grant.key) : undefined;
      if (!grant || !obj) return void res.writeHead(403).end();
      res.writeHead(200, {
        'Content-Type': grant.contentType,
        'Content-Disposition': grant.contentDisposition,
        'Content-Length': obj.bytes.length,
        'Cache-Control': 'private, no-store, max-age=0',
      });
      return void res.end(req.method === 'HEAD' ? undefined : obj.bytes);
    }
    res.writeHead(404).end();
  } catch {
    res.writeHead(500).end();
  }
});

// ------------------------------------------------------------------ app

async function main() {
  const table = createLocalTable();
  await table.create();

  const config = loadConfig({
    NODE_ENV: 'test',
    AWS_REGION: 'us-east-1',
    S3_BUCKET_NAME: 'e2e-synthetic-bucket',
    S3_KEY_PREFIX: 'e2e/',
    CORS_ALLOWED_ORIGINS: APP_ORIGIN,
    LOG_LEVEL: 'warn',
    TRUST_PROXY: '1',
    HOST: '127.0.0.1',
  });
  const authConfig = loadAuthConfig({
    NODE_ENV: 'test',
    COGNITO_USER_POOL_ID: POOL_ID,
    COGNITO_CLIENT_ID: CLIENT_ID,
    COGNITO_CLIENT_SECRET: 'e2e-synthetic-client-secret-0000',
    COGNITO_DOMAIN: 'https://placeholder.invalid',
    APP_ORIGIN,
    SESSION_SECRET: 'e2e-synthetic-session-secret-0123456789abcdef',
    DYNAMODB_TABLE_NAME: table.name,
  });
  // Point the (test-only) login flow at the fake Cognito instead of https://.
  const testAuthConfig = Object.create(authConfig, {
    cognitoDomain: { value: `${FAKE}/cognito`, enumerable: true },
  }) as typeof authConfig;

  const verifier = CognitoJwtVerifier.create({
    userPoolId: POOL_ID,
    tokenUse: 'id',
    clientId: CLIENT_ID,
  });
  verifier.cacheJwks({
    keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }],
  } as unknown as Parameters<typeof verifier.cacheJwks>[0]);

  const db = table.db;
  const storage = new FakeHttpStorage();
  const users = new DynamoUserStore(db, table.name);
  const metadata = new DynamoMetadataStore(db, table.name);
  const audit = new DynamoAuditLog(db, table.name);
  const fileService = new FileService({
    config,
    metadata,
    storage,
    cursorKey: authConfig.cursorKey,
  });
  const services: AppServices = {
    authConfig: testAuthConfig,
    authService: new AuthService(
      testAuthConfig,
      { verify: async (t) => (await verifier.verify(t)) as Record<string, unknown> },
      fakeTokenEndpoint,
    ),
    sessions: new SessionService(new DynamoSessionStore(db, table.name), authConfig),
    users,
    audit,
    metadata,
    uploadService: new UploadService({
      config,
      uploads: new DynamoUploadStore(db, table.name),
      metadata,
      users,
      audit,
      storage,
      defaultLimitBytes: authConfig.defaultStorageLimitBytes,
    }),
    fileService,
    driveService: new DriveService({
      config,
      metadata,
      storage,
      audit,
      files: fileService,
      cursorKey: authConfig.cursorKey,
    }),
  };
  const app = createApp({ config, logger: createLogger('warn'), services });

  fake.listen(FAKE_PORT, '127.0.0.1');
  const api = app.listen(API_PORT, '127.0.0.1', () => {
    process.stdout.write(
      `E2E harness ready: api=127.0.0.1:${API_PORT} fake=${FAKE} app=${APP_ORIGIN}\n`,
    );
  });
  const stop = async () => {
    api.close();
    fake.close();
    await table.destroy();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err: unknown) => {
  process.stderr.write(`E2E harness failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
