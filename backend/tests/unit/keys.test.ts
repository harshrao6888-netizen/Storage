import { describe, expect, it } from 'vitest';
import {
  fileIndexAttributes,
  folderIndexAttributes,
  InvalidIdentifierError,
  keys,
  padSize,
} from '../../src/repositories/keys.ts';
import type { FileRecord, FolderRecord } from '../../src/types/models.ts';
import { newFileId } from '../../src/utils/s3Keys.ts';
import { USER_A } from '../helpers.ts';

function file(overrides: Partial<FileRecord> = {}): FileRecord {
  const fileId = newFileId();
  return {
    userId: USER_A,
    fileId,
    folderId: 'ROOT',
    originalName: 'synthetic.jpg',
    displayName: 'synthetic.jpg',
    nameLower: 'synthetic.jpg',
    mimeType: 'image/jpeg',
    category: 'photo',
    sizeBytes: 1234,
    s3Key: `users/${USER_A}/originals/${fileId}`,
    uploadStatus: 'AVAILABLE',
    isStarred: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    version: 1,
    ...overrides,
  };
}

describe('DynamoDB keys', () => {
  it('places all user-owned items in the caller partition', () => {
    const id = newFileId();
    expect(keys.file(USER_A, id)).toEqual({ PK: `USER#${USER_A}`, SK: `FILE#${id}` });
    expect(keys.folder(USER_A, id)).toEqual({ PK: `USER#${USER_A}`, SK: `FOLDER#${id}` });
    expect(keys.upload(USER_A, id)).toEqual({ PK: `USER#${USER_A}`, SK: `UPLOAD#${id}` });
    expect(keys.profile(USER_A)).toEqual({ PK: `USER#${USER_A}`, SK: 'PROFILE' });
  });

  it.each([['../x'], ['FILE#abc'], ['x#y'], [''], ['ROOT']])('rejects injected ids: %s', (bad) => {
    expect(() => keys.file(USER_A, bad)).toThrow(InvalidIdentifierError);
    expect(() => keys.file(bad, newFileId())).toThrow(InvalidIdentifierError);
  });

  it('only accepts SHA-256 hex for session keys', () => {
    expect(keys.session('a'.repeat(64)).PK).toBe(`SESSION#${'a'.repeat(64)}`);
    expect(() => keys.session('raw-session-id')).toThrow(InvalidIdentifierError);
  });

  it('pads sizes so lexical order equals numeric order', () => {
    expect(padSize(9) < padSize(10)).toBe(true);
    expect(padSize(2 ** 40) > padSize(2 ** 39)).toBe(true);
    expect(() => padSize(-1)).toThrow();
  });
});

describe('sparse index attributes', () => {
  it('indexes available files in browse/category/recent/name indexes', () => {
    const f = file();
    const a = fileIndexAttributes(f);
    expect(a.GSI1PK).toBe(`USER#${USER_A}#PARENT#ROOT`);
    expect(a.GSI1SK).toBe(`F#synthetic.jpg#${f.fileId}`);
    expect(a.GSI4PK).toBe(`USER#${USER_A}#CAT#photo`);
    expect(a.GSI5PK).toBe(`USER#${USER_A}#ALL`);
    expect(a.GSI7PK).toBeUndefined();
    expect(a.GSI8PK).toBeUndefined();
  });

  it('adds starred index only when starred', () => {
    expect(fileIndexAttributes(file({ isStarred: true })).GSI7PK).toBe(`USER#${USER_A}#STARRED`);
  });

  it.each(['PENDING', 'QUARANTINED', 'FAILED', 'DELETING'] as const)(
    'never indexes %s files (invisible to browsing)',
    (status) => {
      expect(fileIndexAttributes(file({ uploadStatus: status }))).toEqual({});
    },
  );

  it('indexes trashed items only in the trash index', () => {
    const a = fileIndexAttributes(file({ deletedAt: '2026-02-01T00:00:00.000Z' }));
    expect(Object.keys(a).sort()).toEqual(['GSI8PK', 'GSI8SK']);
    expect(a.GSI8PK).toBe(`USER#${USER_A}#TRASH`);
  });

  it('sorts folders before files in the same parent', () => {
    const folder: FolderRecord = {
      userId: USER_A,
      folderId: newFileId(),
      parentFolderId: 'ROOT',
      name: 'Zeta',
      nameLower: 'zeta',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      version: 1,
    };
    const d = folderIndexAttributes(folder);
    const f = fileIndexAttributes(file({ nameLower: 'alpha.jpg' }));
    expect(d.GSI1PK).toBe(f.GSI1PK);
    expect(String(d.GSI1SK) < String(f.GSI1SK)).toBe(true);
  });

  it('rejects records with invalid folder references', () => {
    expect(() => fileIndexAttributes(file({ folderId: '../../x' }))).toThrow(
      InvalidIdentifierError,
    );
  });
});
