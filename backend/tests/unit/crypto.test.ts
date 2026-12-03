import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { randomToken, safeEqual, seal, unseal } from '../../src/utils/crypto.ts';

const key = randomBytes(32);

describe('seal / unseal (AES-256-GCM)', () => {
  it('round-trips a payload', () => {
    const sealed = seal(key, { a: 1, b: 'x' }, 60_000);
    expect(unseal(key, sealed)).toEqual({ a: 1, b: 'x' });
  });

  it('does not reveal the plaintext', () => {
    const sealed = seal(key, { verifier: 'synthetic-pkce-verifier-value' }, 60_000);
    expect(Buffer.from(sealed, 'base64url').toString('latin1')).not.toContain('synthetic-pkce');
  });

  it('rejects tampering, wrong keys, expiry and garbage', () => {
    const sealed = seal(key, { a: 1 }, 60_000);
    const raw = Buffer.from(sealed, 'base64url');
    raw.writeUInt8(raw.readUInt8(raw.length - 1) ^ 0x01, raw.length - 1);
    expect(unseal(key, raw.toString('base64url'))).toBeNull();
    expect(unseal(randomBytes(32), sealed)).toBeNull();
    expect(unseal(key, seal(key, { a: 1 }, 1_000, 0), 5_000)).toBeNull();
    expect(unseal(key, 'not-a-sealed-value')).toBeNull();
    expect(unseal(key, '')).toBeNull();
  });
});

describe('tokens', () => {
  it('generates 256-bit base64url tokens', () => {
    const t = randomToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(t);
  });

  it('safeEqual compares exactly', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
