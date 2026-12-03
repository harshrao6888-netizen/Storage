import type { AuthConfig } from '../config/auth.ts';
import type { SessionStore } from '../repositories/sessionRepository.ts';
import type { SessionRecord } from '../types/models.ts';
import { hmacBase64Url, randomToken, sha256Hex } from '../utils/crypto.ts';

/** Authenticated identity attached to a request. Built ONLY from a verified server session. */
export interface AuthContext {
  userId: string;
  email: string | null;
  /** Raw session id from the cookie. In-memory only, never logged or returned. */
  sessionId: string;
  absoluteExpiresAt: number;
}

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url
/** Avoid a DynamoDB write on every request; idle time is tracked at this granularity. */
const TOUCH_INTERVAL_MS = 60_000;

export class SessionService {
  private readonly store: SessionStore;
  private readonly config: AuthConfig;
  private readonly now: () => number;

  constructor(store: SessionStore, config: AuthConfig, now: () => number = Date.now) {
    this.store = store;
    this.config = config;
    this.now = now;
  }

  async create(
    userId: string,
    email: string | null,
  ): Promise<{ sessionId: string; record: SessionRecord }> {
    const sessionId = randomToken(32);
    const t = this.now();
    const record: SessionRecord = {
      userId,
      email,
      createdAt: t,
      lastSeenAt: t,
      absoluteExpiresAt: t + this.config.sessionAbsoluteMs,
    };
    await this.store.create(sha256Hex(sessionId), record);
    return { sessionId, record };
  }

  /** Returns the session if valid; deletes and returns null if expired. Never throws on bad input. */
  async resolve(sessionId: string | undefined): Promise<AuthContext | null> {
    if (!sessionId || !SESSION_ID_PATTERN.test(sessionId)) return null;
    const hash = sha256Hex(sessionId);
    const record = await this.store.get(hash);
    if (!record) return null;

    const t = this.now();
    const idleExpired = t - record.lastSeenAt >= this.config.sessionIdleMs;
    const absoluteExpired = t >= record.absoluteExpiresAt;
    if (idleExpired || absoluteExpired) {
      await this.store.delete(hash);
      return null;
    }

    if (t - record.lastSeenAt >= TOUCH_INTERVAL_MS) {
      try {
        await this.store.touch(hash, t);
      } catch (err) {
        // Deleted concurrently (e.g. logout in another tab): treat as signed out.
        if ((err as { name?: string })?.name === 'ConditionalCheckFailedException') return null;
        throw err;
      }
    }
    return {
      userId: record.userId,
      email: record.email,
      sessionId,
      absoluteExpiresAt: record.absoluteExpiresAt,
    };
  }

  async destroy(sessionId: string | undefined): Promise<void> {
    if (!sessionId || !SESSION_ID_PATTERN.test(sessionId)) return;
    await this.store.delete(sha256Hex(sessionId));
  }

  /** Per-session CSRF token, derived (not stored): HMAC(csrfKey, sessionId). */
  csrfTokenFor(sessionId: string): string {
    return hmacBase64Url(this.config.csrfKey, `csrf:${sessionId}`);
  }

  get idleTimeoutSeconds(): number {
    return Math.floor(this.config.sessionIdleMs / 1000);
  }
}
