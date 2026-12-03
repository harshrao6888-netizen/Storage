import { hkdfSync } from 'node:crypto';
import { z } from 'zod';
import { ConfigError } from './env.ts';

/**
 * Authentication, session and metadata-store configuration (Phase 2).
 *
 * Secrets (Cognito client secret, session secret and keys derived from it) are attached as
 * NON-ENUMERABLE properties: JSON.stringify, object spread, pino and util.inspect never see them.
 */

const USER_POOL_ID_PATTERN = /^[a-z]{2}(-gov)?-[a-z]+-\d_[0-9A-Za-z]{1,55}$/;
const CLIENT_ID_PATTERN = /^[a-z0-9]{1,128}$/;
const TABLE_NAME_PATTERN = /^[A-Za-z0-9_.-]{3,255}$/;

function exactOrigin(requireHttps: boolean) {
  return z.string().refine((value) => {
    try {
      const u = new URL(value);
      if (u.origin !== value.replace(/\/$/, '')) return false;
      return requireHttps
        ? u.protocol === 'https:'
        : u.protocol === 'https:' || u.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'must be an exact origin (scheme://host[:port]) with no path');
}

const authSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    COGNITO_USER_POOL_ID: z.string().regex(USER_POOL_ID_PATTERN, 'must be a Cognito user pool id'),
    COGNITO_CLIENT_ID: z.string().regex(CLIENT_ID_PATTERN, 'must be a Cognito app client id'),
    COGNITO_CLIENT_SECRET: z.string().min(16, 'must be the app client secret'),
    COGNITO_DOMAIN: exactOrigin(true),
    APP_ORIGIN: exactOrigin(false),
    SESSION_SECRET: z.string().min(32, 'must be at least 32 characters of random data'),
    DYNAMODB_TABLE_NAME: z
      .string()
      .regex(TABLE_NAME_PATTERN, 'must be a valid DynamoDB table name'),
    SESSION_IDLE_TIMEOUT_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
    SESSION_ABSOLUTE_TIMEOUT_HOURS: z.coerce.number().int().min(1).max(168).default(12),
    AUTH_ALLOWED_EMAILS: z
      .string()
      .default('')
      .transform((raw) =>
        raw
          .split(',')
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(z.array(z.email())),
    DEFAULT_STORAGE_LIMIT_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(100 * 1024 ** 3),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.APP_ORIGIN.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_ORIGIN'],
        message: 'must use https in production',
      });
    }
  });

export interface AuthConfig {
  readonly userPoolId: string;
  readonly clientId: string;
  readonly cognitoDomain: string;
  readonly appOrigin: string;
  readonly redirectUri: string;
  readonly logoutRedirectUri: string;
  readonly tableName: string;
  readonly sessionIdleMs: number;
  readonly sessionAbsoluteMs: number;
  readonly allowedEmails: readonly string[];
  readonly defaultStorageLimitBytes: number;
  /** Non-enumerable. */
  readonly clientSecret: string;
  /** Non-enumerable: AES-256-GCM key sealing the short-lived login-state cookie. */
  readonly stateKey: Buffer;
  /** Non-enumerable: HMAC key deriving per-session CSRF tokens. */
  readonly csrfKey: Buffer;
  /** Non-enumerable: AES-256-GCM key sealing pagination cursors. */
  readonly cursorKey: Buffer;
}

function deriveKey(secret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'personal-drive', purpose, 32));
}

export function loadAuthConfig(source: NodeJS.ProcessEnv = process.env): AuthConfig {
  const parsed = authSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((i) => `${String(i.path[0] ?? 'env')}: ${i.message}`),
    );
  }
  const env = parsed.data;
  const appOrigin = env.APP_ORIGIN.replace(/\/$/, '');

  const config = {
    userPoolId: env.COGNITO_USER_POOL_ID,
    clientId: env.COGNITO_CLIENT_ID,
    cognitoDomain: env.COGNITO_DOMAIN.replace(/\/$/, ''),
    appOrigin,
    redirectUri: `${appOrigin}/api/v1/auth/callback`,
    logoutRedirectUri: `${appOrigin}/signed-out`,
    tableName: env.DYNAMODB_TABLE_NAME,
    sessionIdleMs: env.SESSION_IDLE_TIMEOUT_MINUTES * 60_000,
    sessionAbsoluteMs: env.SESSION_ABSOLUTE_TIMEOUT_HOURS * 3_600_000,
    allowedEmails: Object.freeze([...env.AUTH_ALLOWED_EMAILS]),
    defaultStorageLimitBytes: env.DEFAULT_STORAGE_LIMIT_BYTES,
  };
  Object.defineProperties(config, {
    clientSecret: { value: env.COGNITO_CLIENT_SECRET, enumerable: false },
    stateKey: { value: deriveKey(env.SESSION_SECRET, 'login-state-v1'), enumerable: false },
    csrfKey: { value: deriveKey(env.SESSION_SECRET, 'csrf-v1'), enumerable: false },
    cursorKey: { value: deriveKey(env.SESSION_SECRET, 'cursor-v1'), enumerable: false },
  });
  return Object.freeze(config) as AuthConfig;
}
