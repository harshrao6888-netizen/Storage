import { describe, expect, it } from 'vitest';
import { SessionService } from '../../src/services/sessionService.ts';
import { sha256Hex } from '../../src/utils/crypto.ts';
import { MemorySessionStore, testAuthConfig, USER_A } from '../helpers.ts';

function setup() {
  let t = 1_000_000;
  const clock = { now: () => t, advance: (ms: number) => (t += ms) };
  const store = new MemorySessionStore();
  const sessions = new SessionService(store, testAuthConfig(), clock.now);
  return { store, sessions, clock };
}

describe('SessionService', () => {
  it('stores only the SHA-256 of the session id', async () => {
    const { store, sessions } = setup();
    const { sessionId } = await sessions.create(USER_A, 'owner@example.com');
    expect(sessionId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect([...store.items.keys()]).toEqual([sha256Hex(sessionId)]);
    expect(JSON.stringify([...store.items.entries()])).not.toContain(sessionId);
  });

  it('resolves a valid session to the stored identity', async () => {
    const { sessions } = setup();
    const { sessionId } = await sessions.create(USER_A, null);
    expect((await sessions.resolve(sessionId))?.userId).toBe(USER_A);
  });

  it('expires after the idle timeout and deletes the session', async () => {
    const { store, sessions, clock } = setup();
    const { sessionId } = await sessions.create(USER_A, null);
    clock.advance(60 * 60_000);
    expect(await sessions.resolve(sessionId)).toBeNull();
    expect(store.items.size).toBe(0);
  });

  it('extends idle time on activity but enforces the absolute timeout', async () => {
    const { sessions, clock } = setup();
    const { sessionId } = await sessions.create(USER_A, null);
    for (let i = 0; i < 11; i++) {
      clock.advance(59 * 60_000);
      expect(await sessions.resolve(sessionId)).not.toBeNull();
    }
    clock.advance(59 * 60_000); // 708 min: still inside the 720 min absolute window
    expect(await sessions.resolve(sessionId)).not.toBeNull();
    clock.advance(59 * 60_000); // 767 min: active, but past the 12 h absolute limit
    expect(await sessions.resolve(sessionId)).toBeNull();
  });

  it('rejects malformed, unknown and destroyed ids', async () => {
    const { sessions } = setup();
    expect(await sessions.resolve(undefined)).toBeNull();
    expect(await sessions.resolve('short')).toBeNull();
    expect(await sessions.resolve('A'.repeat(43))).toBeNull();
    const { sessionId } = await sessions.create(USER_A, null);
    await sessions.destroy(sessionId);
    expect(await sessions.resolve(sessionId)).toBeNull();
  });

  it('derives distinct, stable CSRF tokens per session', async () => {
    const { sessions } = setup();
    const a = await sessions.create(USER_A, null);
    const b = await sessions.create(USER_A, null);
    expect(sessions.csrfTokenFor(a.sessionId)).toBe(sessions.csrfTokenFor(a.sessionId));
    expect(sessions.csrfTokenFor(a.sessionId)).not.toBe(sessions.csrfTokenFor(b.sessionId));
    expect(sessions.csrfTokenFor(a.sessionId)).not.toContain(a.sessionId);
  });
});
