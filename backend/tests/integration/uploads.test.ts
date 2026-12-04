import { createHash } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  APP_ORIGIN,
  buildTestApp,
  type FakeObjectStorage,
  signIn,
  USER_A,
  USER_B,
} from '../helpers.ts';
import { SAMPLES } from '../unit/fileTypes.test.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('base64');
const JPEG = Buffer.concat([SAMPLES.jpg, Buffer.alloc(1000, 7)]);

async function setup(overrides: Record<string, string> = {}, opts: { now?: () => number } = {}) {
  const built = buildTestApp({ S3_KEY_PREFIX: 'dev/', ...overrides }, opts);
  const a = await signIn(built.services, USER_A);
  const b = await signIn(built.services, USER_B);
  const as = (who: typeof a) => ({
    get: (path: string) => request(built.app).get(path).set('Cookie', who.cookie),
    post: (path: string, body: object = {}) =>
      request(built.app)
        .post(path)
        .set('Cookie', who.cookie)
        .set('Origin', APP_ORIGIN)
        .set('X-CSRF-Token', who.csrfToken)
        .send(body),
  });
  const initiate = (
    who: typeof a,
    body: Partial<Record<string, unknown>> = {},
    bytes: Buffer<ArrayBufferLike> = JPEG,
  ) =>
    as(who).post('/api/v1/uploads/initiate', {
      fileName: 'holiday.jpg',
      sizeBytes: bytes.length,
      mimeType: 'image/jpeg',
      checksumSha256: sha(bytes),
      ...body,
    });
  /** Full honest upload: initiate → browser puts bytes to "S3" → complete. */
  const upload = async (
    who: typeof a,
    name: string,
    bytes: Buffer<ArrayBufferLike>,
    mimeType = '',
  ) => {
    const init = await initiate(
      who,
      { fileName: name, mimeType, sizeBytes: bytes.length, checksumSha256: sha(bytes) },
      bytes,
    );
    expect(init.status).toBe(201);
    built.stores.storage.put(built.stores.storage.posts.at(-1)!.key, bytes);
    const done = await as(who).post(`/api/v1/uploads/${init.body.data.uploadId}/complete`);
    expect(done.status).toBe(200);
    return done.body.data.file as { id: string; name: string };
  };
  return { ...built, a, b, as, initiate, upload };
}

describe('GET /uploads/policy', () => {
  it('describes the allowlist and size limit', async () => {
    const { as, a } = await setup();
    const res = await as(a).get('/api/v1/uploads/policy');
    expect(res.body.data.maxFileSizeBytes).toBe(20 * 1024 ** 3);
    expect(res.body.data.multipartThresholdBytes).toBe(100 * 1024 ** 2);
    const exts = res.body.data.allowed.map((r: { extension: string }) => r.extension);
    expect(exts).toContain('jpg');
    expect(exts).not.toContain('exe');
    expect(exts).not.toContain('svg');
    expect(exts).not.toContain('html');
  });
});

describe('POST /uploads/initiate', () => {
  it('reserves quota and returns a presigned POST pinned to a server-generated key', async () => {
    const { initiate, a, stores } = await setup();
    const res = await initiate(a);
    expect(res.status).toBe(201);
    const { uploadId, fileId, url, fields, expiresAt } = res.body.data;
    expect(url).toMatch(/^https:\/\//);
    expect(fields.key).toBe(`dev/users/${USER_A}/originals/${fileId}`);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
    expect(stores.storage.posts.at(-1)).toMatchObject({
      key: `dev/users/${USER_A}/originals/${fileId}`,
      contentType: 'image/jpeg',
      sizeBytes: JPEG.length,
      checksumSha256: sha(JPEG),
      expiresInSeconds: 120, // single POST policies are short-lived (cannot be revoked)
    });
    expect(stores.users.profiles.get(USER_A)).toMatchObject({
      storageReservedBytes: JPEG.length,
      allocatedBytes: JPEG.length,
    });
    const pending = await stores.metadata.getFile(USER_A, fileId);
    expect(pending?.uploadStatus).toBe('PENDING');
    expect(uploadId).not.toBe(fileId);
  });

  it.each([
    [{ fileName: 'virus.exe' }, 415, 'UNSUPPORTED_FILE_TYPE'],
    [{ fileName: 'page.html', mimeType: 'text/html' }, 415, 'UNSUPPORTED_FILE_TYPE'],
    [{ fileName: 'logo.svg', mimeType: 'image/svg+xml' }, 415, 'UNSUPPORTED_FILE_TYPE'],
    [{ fileName: 'photo.jpg', mimeType: 'text/html' }, 415, 'UNSUPPORTED_FILE_TYPE'],
    [{ fileName: '...' }, 400, 'VALIDATION_FAILED'],
    [{ sizeBytes: 20 * 1024 ** 3 + 1 }, 413, 'FILE_TOO_LARGE'],
    [{ checksumSha256: undefined }, 400, 'VALIDATION_FAILED'],
    [{ sizeBytes: 0 }, 400, 'VALIDATION_FAILED'],
    [{ sizeBytes: -5 }, 400, 'VALIDATION_FAILED'],
    [{ sizeBytes: 1.5 }, 400, 'VALIDATION_FAILED'],
    [{ checksumSha256: 'not-a-checksum' }, 400, 'VALIDATION_FAILED'],
    [{ folderId: '../other' }, 400, 'VALIDATION_FAILED'],
    // Mass assignment: identity, keys and state can never be supplied by the client.
    [{ userId: USER_B }, 400, 'VALIDATION_FAILED'],
    [{ s3Key: `users/${USER_B}/originals/x` }, 400, 'VALIDATION_FAILED'],
    [{ key: 'arbitrary/key' }, 400, 'VALIDATION_FAILED'],
    [{ uploadStatus: 'AVAILABLE' }, 400, 'VALIDATION_FAILED'],
  ])('rejects %j → %i %s', async (patch, status, code) => {
    const { initiate, a, stores } = await setup();
    const res = await initiate(a, patch);
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(code);
    expect(stores.storage.posts).toHaveLength(0);
    expect(stores.users.profiles.get(USER_A)?.storageReservedBytes).toBe(0);
  });

  it('rejects a non-existent folder (404) without reserving', async () => {
    const { initiate, a } = await setup();
    const res = await initiate(a, { folderId: '11111111-1111-4111-8111-111111111111' });
    expect(res.status).toBe(404);
  });

  it('enforces the storage quota (including reserved bytes)', async () => {
    const { initiate, a, stores } = await setup();
    stores.users.profiles.get(USER_A)!.storageLimitBytes = 1500;
    expect((await initiate(a)).status).toBe(201); // ~1 KB reserved
    const second = await initiate(a);
    expect(second.status).toBe(413);
    expect(second.body.error.code).toBe('QUOTA_EXCEEDED');
  });

  it('sanitizes display names and never logs them', async () => {
    const { initiate, a, stores, logLines } = await setup();
    const res = await initiate(a, { fileName: 'secret-diagnosis‮gpj.jpg' });
    const f = await stores.metadata.getFile(USER_A, res.body.data.fileId);
    expect(f?.displayName).toBe('secret-diagnosisgpj.jpg');
    expect(logLines.join('')).not.toContain('secret-diagnosis');
  });

  it('requires authentication and CSRF', async () => {
    const { app, a } = await setup();
    expect(
      (await request(app).post('/api/v1/uploads/initiate').set('Origin', APP_ORIGIN).send({}))
        .status,
    ).toBe(401);
    const noCsrf = await request(app)
      .post('/api/v1/uploads/initiate')
      .set('Cookie', a.cookie)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(noCsrf.status).toBe(403);
  });
});

describe('POST /uploads/:id/complete (server-side verification)', () => {
  it('marks the file AVAILABLE only after verifying the stored object', async () => {
    const { initiate, as, a, stores } = await setup();
    const init = (await initiate(a)).body.data;
    // Not uploaded yet.
    const early = await as(a).post(`/api/v1/uploads/${init.uploadId}/complete`);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('UPLOAD_NOT_RECEIVED');

    stores.storage.put(init.fields.key, JPEG);
    const res = await as(a).post(`/api/v1/uploads/${init.uploadId}/complete`);
    expect(res.status).toBe(200);
    expect(res.body.data.file).toEqual({
      id: init.fileId,
      name: 'holiday.jpg',
      mimeType: 'image/jpeg',
      category: 'photo',
      sizeBytes: JPEG.length,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      isStarred: false,
      folderId: 'ROOT',
      previewable: true,
      hasThumbnail: false,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/s3Key|users\/|checksum|v-synthetic/);
    expect(stores.users.profiles.get(USER_A)).toMatchObject({
      storageReservedBytes: 0,
      storageUsedBytes: JPEG.length,
      photoBytes: JPEG.length,
    });

    // Idempotent: repeating complete returns the same file and does not double count.
    const again = await as(a).post(`/api/v1/uploads/${init.uploadId}/complete`);
    expect(again.status).toBe(200);
    expect(stores.users.profiles.get(USER_A)?.storageUsedBytes).toBe(JPEG.length);
  });

  const EXE_AS_JPG = Buffer.concat([SAMPLES.exe, Buffer.alloc(JPEG.length - SAMPLES.exe.length)]);
  type Tamper = (storage: FakeObjectStorage, key: string) => void;
  const cases: [label: string, declared: Buffer, tamper: Tamper][] = [
    [
      'a larger object than declared',
      JPEG,
      (s, k) => s.put(k, Buffer.concat([JPEG, Buffer.from('x')])),
    ],
    [
      'different content (checksum mismatch)',
      JPEG,
      (s, k) =>
        s.put(k, Buffer.concat([SAMPLES.jpg, Buffer.alloc(1000, 9)]), {
          checksum: 'Z'.repeat(43) + '=',
        }),
    ],
    ['an executable disguised as .jpg', EXE_AS_JPG, (s, k) => s.put(k, EXE_AS_JPG)],
    ['an object without SSE-S3 encryption', JPEG, (s, k) => s.put(k, JPEG, { sse: null })],
  ];

  it.each(cases)('rejects and discards %s', async (_label, declared, tamper) => {
    const { initiate, as, a, stores } = await setup();
    const init = (
      await initiate(a, { sizeBytes: declared.length, checksumSha256: sha(declared) }, declared)
    ).body.data;
    tamper(stores.storage, init.fields.key);
    const res = await as(a).post(`/api/v1/uploads/${init.uploadId}/complete`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('UPLOAD_VERIFICATION_FAILED');
    expect(stores.storage.deleted).toContain(init.fields.key);
    expect(await stores.metadata.getFile(USER_A, init.fileId)).toBeNull();
    expect(stores.users.profiles.get(USER_A)).toMatchObject({
      storageReservedBytes: 0,
      storageUsedBytes: 0,
      allocatedBytes: 0,
    });
    // A rejected upload cannot be completed later.
    expect((await as(a).post(`/api/v1/uploads/${init.uploadId}/complete`)).status).toBe(409);
  });

  it('expires abandoned uploads and releases their reservation', async () => {
    let t = Date.now();
    const { initiate, as, a, stores } = await setup({}, { now: () => t });
    const init = (await initiate(a)).body.data;
    t += 45 * 60_000; // past the 30 min upload window, within the 60 min session idle limit
    const res = await as(a).post(`/api/v1/uploads/${init.uploadId}/complete`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('UPLOAD_EXPIRED');
    expect(stores.users.profiles.get(USER_A)?.storageReservedBytes).toBe(0);
  });

  it('finalizes uploads whose complete call was lost (sweep on next initiate)', async () => {
    let t = Date.now();
    const { initiate, a, stores } = await setup({}, { now: () => t });
    const first = (await initiate(a)).body.data;
    stores.storage.put(first.fields.key, JPEG); // uploaded, but the browser never called complete
    t += 45 * 60_000; // past the 30 min upload window, within the 60 min session idle limit
    await initiate(a);
    expect((await stores.metadata.getFile(USER_A, first.fileId))?.uploadStatus).toBe('AVAILABLE');
  });
});

describe('ownership of uploads (IDOR)', () => {
  it('another user cannot complete, abort or inspect my upload', async () => {
    const { initiate, as, a, b, stores } = await setup();
    const init = (await initiate(a)).body.data;
    stores.storage.put(init.fields.key, JPEG);
    for (const path of [
      `/api/v1/uploads/${init.uploadId}/complete`,
      `/api/v1/uploads/${init.uploadId}/abort`,
    ]) {
      const res = await as(b).post(path);
      expect(res.status).toBe(404);
    }
    expect((await as(b).get(`/api/v1/uploads/${init.uploadId}/status`)).status).toBe(404);
    // Still intact for the owner.
    expect((await as(a).post(`/api/v1/uploads/${init.uploadId}/complete`)).status).toBe(200);
  });

  it.each(['not-a-uuid', '../../x', 'UPLOAD#abc'])(
    'rejects malformed upload id %s with 404',
    async (id) => {
      const { as, a } = await setup();
      expect((await as(a).post(`/api/v1/uploads/${encodeURIComponent(id)}/complete`)).status).toBe(
        404,
      );
    },
  );
});

describe('POST /uploads/:id/abort', () => {
  it('releases the reservation, discards any uploaded object, and is idempotent', async () => {
    const { initiate, as, a, stores } = await setup();
    const init = (await initiate(a)).body.data;
    stores.storage.put(init.fields.key, JPEG);
    expect((await as(a).post(`/api/v1/uploads/${init.uploadId}/abort`)).status).toBe(200);
    expect(stores.users.profiles.get(USER_A)?.storageReservedBytes).toBe(0);
    expect(stores.storage.deleted).toContain(init.fields.key);
    expect((await as(a).post(`/api/v1/uploads/${init.uploadId}/abort`)).status).toBe(200);
    expect((await as(a).post(`/api/v1/uploads/${init.uploadId}/complete`)).status).toBe(409);
    expect((await as(a).get(`/api/v1/uploads/${init.uploadId}/status`)).body.data.status).toBe(
      'ABORTED',
    );
  });
});

describe('GET /files', () => {
  it('lists only my available files, paginated with sealed cursors', async () => {
    const { upload, initiate, as, a, b } = await setup();
    for (const n of ['c.jpg', 'a.jpg', 'b.jpg']) await upload(a, n, JPEG);
    await upload(b, 'other-user.jpg', JPEG);
    await initiate(a, { fileName: 'still-pending.jpg' });

    const p1 = await as(a).get('/api/v1/files?sort=name&order=asc&limit=2');
    expect(p1.status).toBe(200);
    expect(p1.body.data.map((f: { name: string }) => f.name)).toEqual(['a.jpg', 'b.jpg']);
    const cursor = p1.body.meta.nextCursor;
    expect(cursor).toBeTypeOf('string');
    expect(cursor).not.toMatch(/USER#|offset|8f3c1b2a/);

    const p2 = await as(a).get(
      `/api/v1/files?sort=name&order=asc&limit=2&cursor=${encodeURIComponent(cursor)}`,
    );
    expect(p2.body.data.map((f: { name: string }) => f.name)).toEqual(['c.jpg']);
    expect(p2.body.meta.nextCursor).toBeUndefined();

    // Another user (or another query) cannot reuse the cursor.
    expect(
      (
        await as(b).get(
          `/api/v1/files?sort=name&order=asc&limit=2&cursor=${encodeURIComponent(cursor)}`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await as(a).get(
          `/api/v1/files?sort=size&order=asc&limit=2&cursor=${encodeURIComponent(cursor)}`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await as(a).get(
          `/api/v1/files?cursor=${encodeURIComponent(cursor.slice(0, -3) + 'AAA')}&sort=name&order=asc&limit=2`,
        )
      ).status,
    ).toBe(400);
  });

  it('filters by category and validates parameters', async () => {
    const { upload, as, a } = await setup();
    await upload(a, 'p.jpg', JPEG);
    await upload(a, 'doc.pdf', Buffer.concat([SAMPLES.pdf, Buffer.alloc(100)]));
    const docs = await as(a).get('/api/v1/files?category=document');
    expect(docs.body.data.map((f: { name: string }) => f.name)).toEqual(['doc.pdf']);
    expect((await as(a).get('/api/v1/files?category=photo&sort=name')).status).toBe(400);
    expect((await as(a).get('/api/v1/files?limit=1000')).status).toBe(400);
    expect((await as(a).get('/api/v1/files?userId=' + USER_A)).status).toBe(400);
    expect((await as(a).get('/api/v1/files?sort[$ne]=x')).status).toBe(400);
  });
});

describe('GET /files/:id, preview and download', () => {
  it("returns my file and hides everyone else's (404, not 403)", async () => {
    const { upload, as, a, b } = await setup();
    const f = await upload(a, 'mine.jpg', JPEG);
    expect((await as(a).get(`/api/v1/files/${f.id}`)).body.data.name).toBe('mine.jpg');
    for (const path of [
      `/api/v1/files/${f.id}`,
      `/api/v1/files/${f.id}/preview`,
      `/api/v1/files/${f.id}/download`,
    ]) {
      const res = await as(b).get(path);
      expect(res.status).toBe(404);
      expect(res.headers.location).toBeUndefined();
    }
  });

  it('pending uploads are not reachable', async () => {
    const { initiate, as, a } = await setup();
    const init = (await initiate(a)).body.data;
    expect((await as(a).get(`/api/v1/files/${init.fileId}`)).status).toBe(404);
    expect((await as(a).get(`/api/v1/files/${init.fileId}/download`)).status).toBe(404);
  });

  it('preview redirects to a short-lived inline URL with no-store caching', async () => {
    const { upload, as, a, stores, logLines } = await setup();
    const f = await upload(a, 'view.jpg', JPEG);
    const res = await as(a).get(`/api/v1/files/${f.id}/preview`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^https:\/\/synthetic-test-bucket\.s3/);
    expect(res.headers['cache-control']).toBe('no-store, private');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(stores.storage.gets.at(-1)).toMatchObject({
      contentType: 'image/jpeg',
      contentDisposition: 'inline',
      expiresInSeconds: 300,
    });
    // Regression: never pin a version (needs s3:GetObjectVersion, which is not granted).
    expect(stores.storage.gets.at(-1)?.versionId).toBeUndefined();
    expect(logLines.join('')).not.toContain('synthetic-presigned-signature');
  });

  it('downloads are always attachments; non-media cannot be previewed', async () => {
    const { upload, as, a, stores } = await setup();
    const f = await upload(a, 'report.docx', Buffer.concat([SAMPLES.docx, Buffer.alloc(100)]));
    expect((await as(a).get(`/api/v1/files/${f.id}/preview`)).status).toBe(415);
    const dl = await as(a).get(`/api/v1/files/${f.id}/download`);
    expect(dl.status).toBe(302);
    expect(stores.storage.gets.at(-1)?.contentDisposition).toMatch(
      /^attachment; filename="report\.docx"/,
    );
  });

  it('video previews get a longer-lived URL for playback', async () => {
    const { upload, as, a, stores } = await setup();
    const f = await upload(a, 'clip.mp4', Buffer.concat([SAMPLES.mp4, Buffer.alloc(100)]));
    expect((await as(a).get(`/api/v1/files/${f.id}/preview`)).status).toBe(302);
    expect(stores.storage.gets.at(-1)?.expiresInSeconds).toBe(1800);
  });
});
