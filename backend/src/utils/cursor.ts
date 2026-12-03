import { seal, unseal } from './crypto.ts';
import { AppError } from './errors.ts';

/**
 * Opaque pagination cursors: the DynamoDB LastEvaluatedKey is sealed (AES-256-GCM) together with
 * the caller's userId and the query shape. A cursor therefore cannot be forged, decoded, replayed
 * by another user, or reused with a different query to jump into another partition/index.
 */
const CURSOR_TTL_MS = 24 * 3600_000;

interface CursorPayload {
  u: string;
  q: string;
  k: Record<string, unknown>;
}

export function encodeCursor(
  key: Buffer,
  userId: string,
  queryShape: string,
  lastKey: Record<string, unknown> | undefined,
): string | undefined {
  if (!lastKey) return undefined;
  return seal(key, { u: userId, q: queryShape, k: lastKey } satisfies CursorPayload, CURSOR_TTL_MS);
}

export function decodeCursor(
  key: Buffer,
  userId: string,
  queryShape: string,
  cursor: string | undefined,
): Record<string, unknown> | undefined {
  if (cursor === undefined) return undefined;
  const payload = cursor.length <= 2048 ? unseal<CursorPayload>(key, cursor) : null;
  if (!payload || payload.u !== userId || payload.q !== queryShape) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid or expired cursor.');
  }
  return payload.k;
}
