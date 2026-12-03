import pino, { type DestinationStream, type Logger } from 'pino';

const CENSOR = '[REDACTED]';

/**
 * Keys that must never appear in logs. Matched at the top level and one level deep.
 * Covers credentials, auth material, presigned URLs, and private file metadata.
 */
export const SENSITIVE_KEYS = [
  'password',
  'secret',
  'token',
  'accessToken',
  'idToken',
  'refreshToken',
  'authorizationCode',
  'sessionId',
  'csrfToken',
  'stateCookie',
  'nonce',
  'clientSecret',
  'logoutUrl',
  'authorizeUrl',
  'codeVerifier',
  'cookie',
  'authorization',
  'accessKeyId',
  'secretAccessKey',
  'sessionToken',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'url',
  'uploadUrl',
  'downloadUrl',
  'presignedUrl',
  'fields',
  'originalName',
  'displayName',
  'fileName',
  'filename',
  'folderName',
  'email',
  'exif',
] as const;

const REDACT_PATHS = [
  ...SENSITIVE_KEYS,
  ...SENSITIVE_KEYS.map((k) => `*.${k}`),
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
];

export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      base: undefined, // omit pid/hostname
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: { paths: REDACT_PATHS, censor: CENSOR },
      formatters: { level: (label) => ({ level: label }) },
    },
    destination,
  );
}
