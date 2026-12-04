import { z } from 'zod';

/**
 * Environment validation.
 *
 * Design rules:
 *  - AWS credentials (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_SESSION_TOKEN) are NEVER
 *    read into the config object. The AWS SDK default credential provider chain reads them
 *    directly from the process environment (local dev) or the EC2 instance role (production).
 *    This guarantees credential values cannot leak through config logging or serialization.
 *  - Validation errors report variable NAMES and rule messages only, never received values.
 */

const AWS_REGION_PATTERN = /^[a-z]{2}(-gov|-iso[a-z]?)?-[a-z]+-\d$/;
// S3 general-purpose bucket naming rules (lowercase, digits, dots, hyphens; 3-63 chars).
const S3_BUCKET_PATTERN = /^(?!xn--)(?!sthree-)(?!.*-s3alias$)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
// Optional key prefix used to isolate dev/test data, e.g. "dev/". Empty means no prefix.
const S3_KEY_PREFIX_PATTERN = /^([a-z0-9][a-z0-9-]{0,30}\/)?$/;

const originList = z
  .string()
  .transform((raw) =>
    raw
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  )
  .pipe(
    z
      .array(
        z.string().refine((o) => {
          if (o === '*' || o.includes('*')) return false;
          try {
            const u = new URL(o);
            // An origin has no path, query or fragment.
            return (
              (u.protocol === 'https:' || u.protocol === 'http:') &&
              u.origin === o.replace(/\/$/, '')
            );
          } catch {
            return false;
          }
        }, 'must be a list of exact origins (scheme://host[:port]); wildcards are not allowed'),
      )
      .min(1),
  );

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    AWS_REGION: z.string().regex(AWS_REGION_PATTERN, 'must be a valid AWS region code'),
    S3_BUCKET_NAME: z.string().regex(S3_BUCKET_PATTERN, 'must be a valid S3 bucket name'),
    S3_KEY_PREFIX: z
      .string()
      .regex(S3_KEY_PREFIX_PATTERN, 'must be empty or a short lowercase segment ending in "/"')
      .default(''),

    CORS_ALLOWED_ORIGINS: originList.default(['http://localhost:5173']),
    // Number of trusted reverse-proxy hops (0 = trust none). Set to 1 behind Nginx.
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),

    RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .default(15 * 60 * 1000),
    // Generous per-IP ceiling: bulk uploads and galleries make many small requests.
    // Login endpoints have their own much stricter limiter.
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(2000),
    REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),

    // Single-request (presigned POST) upload ceiling; larger files need multipart (Phase 5).
    MAX_SINGLE_UPLOAD_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(5 * 1024 ** 3)
      .default(100 * 1024 ** 2),
    // Largest file accepted at all (multipart). S3's own limit is 5 TiB.
    MAX_FILE_SIZE_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(5 * 1024 ** 4)
      .default(20 * 1024 ** 3),
    MULTIPART_PART_SIZE_BYTES: z.coerce
      .number()
      .int()
      .min(5 * 1024 ** 2)
      .max(512 * 1024 ** 2)
      .default(16 * 1024 ** 2),
    MULTIPART_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(72).default(24),
    UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    // Single-request presigned POST lifetime (cannot be revoked once issued; keep short).
    UPLOAD_POST_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(120),
    DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
    MEDIA_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(1800),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      for (const origin of env.CORS_ALLOWED_ORIGINS) {
        if (!origin.startsWith('https://')) {
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ALLOWED_ORIGINS'],
            message: 'all origins must use https in production',
          });
        }
      }
    }
  });

export interface AppConfig {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly isProduction: boolean;
  readonly host: string;
  readonly port: number;
  readonly logLevel: string;
  readonly aws: {
    readonly region: string;
    /** True if long-lived keys are present in the environment. Value is never stored. */
    readonly usesStaticCredentials: boolean;
  };
  readonly s3: {
    readonly bucketName: string;
    readonly keyPrefix: string;
  };
  readonly cors: { readonly allowedOrigins: readonly string[] };
  readonly trustProxy: number;
  readonly rateLimit: { readonly windowMs: number; readonly max: number };
  readonly requestTimeoutMs: number;
  readonly uploads: {
    /** Files smaller than this use one presigned POST; larger ones use multipart. */
    readonly maxSingleUploadBytes: number;
    readonly maxFileSizeBytes: number;
    readonly partSizeBytes: number;
    readonly multipartSessionTtlMs: number;
    readonly uploadUrlTtlSeconds: number;
    readonly postUrlTtlSeconds: number;
  };
  readonly downloads: {
    /** Downloads and image/PDF previews. */
    readonly urlTtlSeconds: number;
    /** Video/audio playback (range requests continue for the whole viewing). */
    readonly mediaUrlTtlSeconds: number;
  };
}

export class ConfigError extends Error {
  readonly issues: readonly string[];
  constructor(issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    // Report only the variable name and the rule; never echo received values.
    const issues = parsed.error.issues.map((i) => `${String(i.path[0] ?? 'env')}: ${i.message}`);
    throw new ConfigError(issues);
  }
  const env = parsed.data;

  const config: AppConfig = {
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    aws: {
      region: env.AWS_REGION,
      usesStaticCredentials: Boolean(source.AWS_ACCESS_KEY_ID || source.AWS_SECRET_ACCESS_KEY),
    },
    s3: { bucketName: env.S3_BUCKET_NAME, keyPrefix: env.S3_KEY_PREFIX },
    cors: { allowedOrigins: Object.freeze([...env.CORS_ALLOWED_ORIGINS]) },
    trustProxy: env.TRUST_PROXY,
    rateLimit: { windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.RATE_LIMIT_MAX },
    requestTimeoutMs: env.REQUEST_TIMEOUT_MS,
    uploads: {
      maxSingleUploadBytes: env.MAX_SINGLE_UPLOAD_BYTES,
      maxFileSizeBytes: Math.max(env.MAX_FILE_SIZE_BYTES, env.MAX_SINGLE_UPLOAD_BYTES),
      partSizeBytes: env.MULTIPART_PART_SIZE_BYTES,
      multipartSessionTtlMs: env.MULTIPART_SESSION_TTL_HOURS * 3_600_000,
      uploadUrlTtlSeconds: env.UPLOAD_URL_TTL_SECONDS,
      postUrlTtlSeconds: env.UPLOAD_POST_TTL_SECONDS,
    },
    downloads: {
      urlTtlSeconds: env.DOWNLOAD_URL_TTL_SECONDS,
      mediaUrlTtlSeconds: env.MEDIA_URL_TTL_SECONDS,
    },
  };
  return Object.freeze(config);
}
