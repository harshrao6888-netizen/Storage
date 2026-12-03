import { describe, expect, it } from 'vitest';
import {
  InvalidKeyComponentError,
  isOwnedKey,
  isValidFileId,
  newFileId,
  originalObjectKey,
  thumbnailObjectKey,
} from '../../src/utils/s3Keys.ts';

const userA = '8f3c1b2a-1111-4c2d-9e3f-0123456789ab';
const userB = '9a4d2c3b-2222-4d3e-8f40-123456789abc';

describe('S3 object keys', () => {
  it('generates RFC 4122 v4 file ids that are unique', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newFileId()));
    expect(ids.size).toBe(1000);
    for (const id of ids) expect(isValidFileId(id)).toBe(true);
  });

  it('builds original and thumbnail keys from user id and file id only', () => {
    const fileId = newFileId();
    expect(originalObjectKey('', userA, fileId)).toBe(`users/${userA}/originals/${fileId}`);
    expect(thumbnailObjectKey('dev/', userA, fileId)).toBe(
      `dev/users/${userA}/thumbnails/${fileId}.webp`,
    );
  });

  it.each([
    ['../../etc/passwd'],
    ['users/other/originals/x'],
    ['a/b'],
    ['photo.jpg'],
    [''],
    ['%2e%2e%2f'],
  ])('rejects a non-UUID file id: %s', (bad) => {
    expect(() => originalObjectKey('', userA, bad)).toThrow(InvalidKeyComponentError);
  });

  it.each([['../x'], ['a/b'], [''], ['short'], ['user id with spaces']])(
    'rejects an invalid user id: %s',
    (bad) => {
      expect(() => originalObjectKey('', bad, newFileId())).toThrow(InvalidKeyComponentError);
    },
  );

  it('rejects unsafe prefixes', () => {
    expect(() => originalObjectKey('../', userA, newFileId())).toThrow(InvalidKeyComponentError);
    expect(() => originalObjectKey('/abs/', userA, newFileId())).toThrow(InvalidKeyComponentError);
  });

  it('isOwnedKey only accepts the exact keys for the owner and file', () => {
    const fileId = newFileId();
    const other = newFileId();
    expect(isOwnedKey('', userA, fileId, originalObjectKey('', userA, fileId))).toBe(true);
    expect(isOwnedKey('', userA, fileId, thumbnailObjectKey('', userA, fileId))).toBe(true);
    // Another user's key for the same file id.
    expect(isOwnedKey('', userA, fileId, originalObjectKey('', userB, fileId))).toBe(false);
    // Same user, different file.
    expect(isOwnedKey('', userA, fileId, originalObjectKey('', userA, other))).toBe(false);
    // Arbitrary keys.
    expect(isOwnedKey('', userA, fileId, `users/${userA}/originals/${fileId}/../x`)).toBe(false);
    expect(isOwnedKey('', userA, fileId, 'sample.jpg')).toBe(false);
    // Prefix mismatch.
    expect(isOwnedKey('dev/', userA, fileId, originalObjectKey('', userA, fileId))).toBe(false);
  });
});
