import { createHash } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { expectedPartSize, planParts } from '../../src/services/uploadService.ts';
import { APP_ORIGIN, buildTestApp, signIn, USER_A, USER_B } from '../helpers.ts';

const MIB = 1024 * 1024;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('base64');

/** Synthetic MP4: ftyp header + filler (6 MiB → two 5 MiB-part layout). */
function syntheticMp4(size: number) {
  const b = Buffer.alloc(size, 7);
  Buffer.from([0, 0, 0, 0x18]).copy(b, 0);
  b.write('ftypisom', 4, 'latin1');
  return b;
}
const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(2000, 3)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(996, 1)]);

async function setup(overrides: Record<string, string> = {}) {
  const built = buildTestApp({
    S3_KEY_PREFIX: 'dev/',
    MAX_SINGLE_UPLOAD_BYTES: String(1024),
    MULTIPART_PART_SIZE_BYTES: String(5 * MIB),
    ...overrides,
  });
  const a = await signIn(built.services, USER_A);
  const b = await signIn(built.services, USER_B);
  const as = (who: typeof a) => ({
    get: (path: string) => request(built.app).get(`/api/v1${path}`).set('Cookie', who.cookie),
    post: (path: string, body: object = {}) =>
      request(built.app)
        .post(`/api/v1${path}`)
        .set('Cookie', who.cookie)
        .set('Origin', APP_ORIGIN)
        .set('X-CSRF-Token', who.csrfToken)
        .send(body),
  });
  return { ...built, a, b, as };
}

/** Initiates a multipart upload and returns helpers to upload its parts. */
async function startMultipart(
  ctx: Awaited<ReturnType<typeof setup>>,
  bytes: Buffer,
  name = 'clip.mp4',
) {
  const res = await ctx.as(ctx.a).post('/uploads/initiate', {
    fileName: name,
    sizeBytes: bytes.length,
    mimeType: 'video/mp4',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const init = res.body.data;
  const mpuId = [...ctx.stores.storage.multiparts.keys()].at(-1)!;
  const slice = (n: number) =>
    bytes.subarray((n - 1) * init.partSizeBytes, Math.min(n * init.partSizeBytes, bytes.length));
  return { init, mpuId, slice };
}

describe('multipart part planning', () => {
  it('uses the preferred part size and stays within 10,000 parts', () => {
    expect(planParts(20 * 1024 ** 3, 16 * MIB)).toEqual({
      partSizeBytes: 16 * MIB,
      partCount: 1280,
    });
    const huge = planParts(500 * 1024 ** 3, 16 * MIB);
    expect(huge.partCount).toBeLessThanOrEqual(10_000);
    expect(huge.partSizeBytes % MIB).toBe(0);
    const s = { expectedSizeBytes: 11 * MIB, partSizeBytes: 5 * MIB, partCount: 3 } as never;
    expect([1, 2, 3].map((n) => expectedPartSize(s, n))).toEqual([5 * MIB, 5 * MIB, MIB]);
  });
});

describe('multipart uploads', () => {
  it('runs the full flow: initiate → presign parts → upload → complete (verified)', async () => {
    const ctx = await setup();
    const bytes = syntheticMp4(6 * MIB);
    const { init, mpuId, slice } = await startMultipart(ctx, bytes);
    expect(init).toMatchObject({ method: 'MULTIPART', partSizeBytes: 5 * MIB, partCount: 2 });
    expect(init).not.toHaveProperty('url');

    const presign = await ctx.as(ctx.a).post(`/uploads/${init.uploadId}/parts/presign`, {
      parts: [1, 2].map((n) => ({ partNumber: n, checksumSha256: sha(slice(n)) })),
    });
    expect(presign.status).toBe(200);
    expect(presign.body.data.parts[0].headers['x-amz-checksum-sha256']).toBe(sha(slice(1)));
    // Each URL is signed for the exact length of its part.
    expect(ctx.stores.storage.partPresigns.map((p) => p.contentLength)).toEqual([5 * MIB, MIB]);

    // Only part 1 uploaded → not complete yet; status reports progress for resume.
    ctx.stores.storage.putPart(mpuId, 1, slice(1));
    const early = await ctx.as(ctx.a).post(`/uploads/${init.uploadId}/complete`);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('UPLOAD_NOT_RECEIVED');
    const status = await ctx.as(ctx.a).get(`/uploads/${init.uploadId}/status`);
    expect(status.body.data).toMatchObject({
      method: 'MULTIPART',
      partCount: 2,
      uploadedParts: [{ partNumber: 1, sizeBytes: 5 * MIB }],
    });

    ctx.stores.storage.putPart(mpuId, 2, slice(2));
    const done = await ctx.as(ctx.a).post(`/uploads/${init.uploadId}/complete`);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.data.file).toMatchObject({ category: 'video', sizeBytes: 6 * MIB });
    expect(ctx.stores.users.profiles.get(USER_A)).toMatchObject({
      storageUsedBytes: 6 * MIB,
      storageReservedBytes: 0,
      videoBytes: 6 * MIB,
    });
    // Idempotent repeat.
    expect((await ctx.as(ctx.a).post(`/uploads/${init.uploadId}/complete`)).status).toBe(200);
  });

  it('validates part requests', async () => {
    const ctx = await setup();
    const { init } = await startMultipart(ctx, syntheticMp4(6 * MIB));
    const ok = sha(Buffer.from('x'));
    const bad = [
      { parts: [{ partNumber: 3, checksumSha256: ok }] }, // beyond partCount
      {
        parts: [
          { partNumber: 1, checksumSha256: ok },
          { partNumber: 1, checksumSha256: ok },
        ],
      },
      { parts: [{ partNumber: 0, checksumSha256: ok }] },
      { parts: [{ partNumber: 1, checksumSha256: 'nope' }] },
      { parts: [] },
      { parts: Array.from({ length: 21 }, (_, i) => ({ partNumber: i + 1, checksumSha256: ok })) },
      { parts: [{ partNumber: 1, checksumSha256: ok, key: 'other' }] },
    ];
    for (const body of bad) {
      expect(
        (await ctx.as(ctx.a).post(`/uploads/${init.uploadId}/parts/presign`, body)).status,
      ).toBe(400);
    }
    // Another user's upload is invisible.
    const foreign = await ctx.as(ctx.b).post(`/uploads/${init.uploadId}/parts/presign`, {
      parts: [{ partNumber: 1, checksumSha256: ok }],
    });
    expect(foreign.status).toBe(404);
  });

  it('rejects wrongly sized parts and content that is not what it claims to be', async () => {
    for (const tamper of ['short-part', 'not-a-video'] as const) {
      const ctx = await setup();
      const bytes =
        tamper === 'not-a-video'
          ? Buffer.alloc(6 * MIB, 0x4d) /* "MMMM…" */
          : syntheticMp4(6 * MIB);
      const { init, mpuId, slice } = await startMultipart(ctx, bytes);
      ctx.stores.storage.putPart(mpuId, 1, slice(1));
      ctx.stores.storage.putPart(
        mpuId,
        2,
        tamper === 'short-part' ? slice(2).subarray(1) : slice(2),
      );
      const res = await ctx.as(ctx.a).post(`/uploads/${init.uploadId}/complete`);
      expect(res.status, tamper).toBe(422);
      expect(ctx.stores.users.profiles.get(USER_A)).toMatchObject({
        storageReservedBytes: 0,
        storageUsedBytes: 0,
      });
      expect(await ctx.stores.metadata.getFile(USER_A, init.fileId)).toBeNull();
    }
  });

  it('abort cancels the S3 multipart upload and releases the reservation', async () => {
    const ctx = await setup();
    const { init, mpuId } = await startMultipart(ctx, syntheticMp4(6 * MIB));
    expect((await ctx.as(ctx.a).post(`/uploads/${init.uploadId}/abort`)).status).toBe(200);
    expect(ctx.stores.storage.aborted).toContain(mpuId);
    expect(ctx.stores.users.profiles.get(USER_A)?.storageReservedBytes).toBe(0);
    const late = await ctx.as(ctx.a).post(`/uploads/${init.uploadId}/parts/presign`, {
      parts: [{ partNumber: 1, checksumSha256: sha(Buffer.from('x')) }],
    });
    expect(late.status).toBe(409);
  });

  it('aborts the S3 upload when the quota is exceeded, and rejects files over the maximum', async () => {
    const ctx = await setup({ MAX_FILE_SIZE_BYTES: String(8 * MIB) });
    ctx.stores.users.profiles.get(USER_A)!.storageLimitBytes = 2 * MIB;
    const res = await ctx.as(ctx.a).post('/uploads/initiate', {
      fileName: 'big.mp4',
      sizeBytes: 6 * MIB,
      mimeType: 'video/mp4',
    });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('QUOTA_EXCEEDED');
    expect(ctx.stores.storage.multiparts.size).toBe(0);

    const tooBig = await ctx.as(ctx.a).post('/uploads/initiate', {
      fileName: 'huge.mp4',
      sizeBytes: 8 * MIB + 1,
      mimeType: 'video/mp4',
    });
    expect(tooBig.body.error.code).toBe('FILE_TOO_LARGE');
  });
});

describe('thumbnails', () => {
  async function photo(ctx: Awaited<ReturnType<typeof setup>>, who = ctx.a) {
    const init = await ctx.as(who).post('/uploads/initiate', {
      fileName: 'p.jpg',
      sizeBytes: JPEG.length,
      mimeType: 'image/jpeg',
      checksumSha256: sha(JPEG),
    });
    ctx.stores.storage.put(init.body.data.fields.key, JPEG);
    return (await ctx.as(who).post(`/uploads/${init.body.data.uploadId}/complete`)).body.data.file;
  }

  it('authorises, verifies and serves a WebP thumbnail with media metadata', async () => {
    const ctx = await setup({ MAX_SINGLE_UPLOAD_BYTES: String(100 * MIB) });
    const f = await photo(ctx);
    expect(f.hasThumbnail).toBe(false);
    expect((await ctx.as(ctx.a).get(`/files/${f.id}/thumbnail`)).status).toBe(404);

    const res = await ctx.as(ctx.a).post(`/files/${f.id}/thumbnail`, {
      sizeBytes: WEBP.length,
      checksumSha256: sha(WEBP),
      width: 4000,
      height: 3000,
    });
    expect(res.status).toBe(200);
    const post = ctx.stores.storage.posts.at(-1)!;
    expect(post).toMatchObject({
      key: `dev/users/${USER_A}/thumbnails/${f.id}.webp`,
      contentType: 'image/webp',
      sizeBytes: WEBP.length,
    });
    ctx.stores.storage.put(post.key, WEBP);
    const done = await ctx.as(ctx.a).post(`/files/${f.id}/thumbnail/complete`);
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ hasThumbnail: true, width: 4000, height: 3000 });
    const thumb = await ctx.as(ctx.a).get(`/files/${f.id}/thumbnail`);
    expect(thumb.status).toBe(302);
    expect(ctx.stores.storage.gets.at(-1)).toMatchObject({
      contentType: 'image/webp',
      contentDisposition: 'inline',
    });
  });

  it('rejects non-WebP or oversized thumbnails, documents, and other users', async () => {
    const ctx = await setup({ MAX_SINGLE_UPLOAD_BYTES: String(100 * MIB) });
    const f = await photo(ctx);
    await ctx
      .as(ctx.a)
      .post(`/files/${f.id}/thumbnail`, { sizeBytes: JPEG.length, checksumSha256: sha(JPEG) });
    const key = ctx.stores.storage.posts.at(-1)!.key;
    ctx.stores.storage.put(key, JPEG); // a JPEG pretending to be the thumbnail
    const res = await ctx.as(ctx.a).post(`/files/${f.id}/thumbnail/complete`);
    expect(res.status).toBe(422);
    expect(ctx.stores.storage.deleted).toContain(key);
    expect((await ctx.as(ctx.a).get(`/files/${f.id}`)).body.data.hasThumbnail).toBe(false);

    expect(
      (
        await ctx
          .as(ctx.a)
          .post(`/files/${f.id}/thumbnail`, { sizeBytes: 600 * 1024, checksumSha256: sha(WEBP) })
      ).status,
    ).toBe(400);
    expect((await ctx.as(ctx.a).post(`/files/${f.id}/thumbnail/complete`)).status).toBe(409);
    expect(
      (
        await ctx
          .as(ctx.b)
          .post(`/files/${f.id}/thumbnail`, { sizeBytes: WEBP.length, checksumSha256: sha(WEBP) })
      ).status,
    ).toBe(404);
    expect((await ctx.as(ctx.b).get(`/files/${f.id}/thumbnail`)).status).toBe(404);

    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(100)]);
    const init = await ctx.as(ctx.a).post('/uploads/initiate', {
      fileName: 'd.pdf',
      sizeBytes: pdf.length,
      mimeType: '',
      checksumSha256: sha(pdf),
    });
    ctx.stores.storage.put(init.body.data.fields.key, pdf);
    const doc = (await ctx.as(ctx.a).post(`/uploads/${init.body.data.uploadId}/complete`)).body.data
      .file;
    expect(
      (
        await ctx
          .as(ctx.a)
          .post(`/files/${doc.id}/thumbnail`, { sizeBytes: WEBP.length, checksumSha256: sha(WEBP) })
      ).status,
    ).toBe(415);
  });
});

describe('security review regressions', () => {
  it('#1: re-uploads after abort are deleted once the POST window closes', async () => {
    let t = Date.now();
    const built = buildTestApp({ S3_KEY_PREFIX: 'dev/' }, { now: () => t });
    const a = await signIn(built.services, USER_A);
    const post = (path: string, body: object = {}) =>
      request(built.app)
        .post(`/api/v1${path}`)
        .set('Cookie', a.cookie)
        .set('Origin', APP_ORIGIN)
        .set('X-CSRF-Token', a.csrfToken)
        .send(body);
    const init = (
      await post('/uploads/initiate', {
        fileName: 'p.jpg',
        sizeBytes: JPEG.length,
        mimeType: 'image/jpeg',
        checksumSha256: sha(JPEG),
      })
    ).body.data;
    expect(built.stores.storage.posts.at(-1)?.expiresInSeconds).toBe(120);
    await post(`/uploads/${init.uploadId}/abort`);
    // Attacker re-uses the still-valid POST policy after abort.
    built.stores.storage.put(init.fields.key, JPEG);
    t += 20 * 60_000; // past the POST window + grace, within the session idle limit
    await post('/uploads/initiate', {
      fileName: 'q.jpg',
      sizeBytes: JPEG.length,
      mimeType: 'image/jpeg',
      checksumSha256: sha(JPEG),
    }); // triggers the sweep
    expect(await built.stores.storage.head(init.fields.key)).toBeNull();
    expect(
      built.stores.storage.deleted.filter((k) => k === init.fields.key).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('#2: only one thumbnail policy at a time; a failed check clears the old thumbnail', async () => {
    const ctx = await setup({ MAX_SINGLE_UPLOAD_BYTES: String(100 * MIB) });
    const init = await ctx.as(ctx.a).post('/uploads/initiate', {
      fileName: 'p.jpg',
      sizeBytes: JPEG.length,
      mimeType: 'image/jpeg',
      checksumSha256: sha(JPEG),
    });
    ctx.stores.storage.put(init.body.data.fields.key, JPEG);
    const f = (await ctx.as(ctx.a).post(`/uploads/${init.body.data.uploadId}/complete`)).body.data
      .file;
    const first = await ctx
      .as(ctx.a)
      .post(`/files/${f.id}/thumbnail`, { sizeBytes: WEBP.length, checksumSha256: sha(WEBP) });
    expect(first.status).toBe(200);
    const second = await ctx
      .as(ctx.a)
      .post(`/files/${f.id}/thumbnail`, { sizeBytes: WEBP.length, checksumSha256: sha(WEBP) });
    expect(second.status).toBe(409);
    // Verified thumbnail, then a later failing attempt must not leave a dangling thumbnailKey.
    const key = ctx.stores.storage.posts.at(-1)!.key;
    ctx.stores.storage.put(key, WEBP);
    expect(
      (await ctx.as(ctx.a).post(`/files/${f.id}/thumbnail/complete`)).body.data.hasThumbnail,
    ).toBe(true);
    const rec = ctx.stores.metadata.files.get(`${USER_A}/${f.id}`)!;
    rec.thumbnailPolicyExpiresAt = new Date(Date.now() - 1000).toISOString();
    await ctx
      .as(ctx.a)
      .post(`/files/${f.id}/thumbnail`, { sizeBytes: JPEG.length, checksumSha256: sha(JPEG) });
    ctx.stores.storage.put(key, JPEG);
    expect((await ctx.as(ctx.a).post(`/files/${f.id}/thumbnail/complete`)).status).toBe(422);
    expect((await ctx.as(ctx.a).get(`/files/${f.id}`)).body.data.hasThumbnail).toBe(false);
  });

  it('#3: GET /folders/ROOT is a clean 404, not a 500', async () => {
    const ctx = await setup();
    const res = await ctx.as(ctx.a).get('/folders/ROOT');
    expect(res.status).toBe(404);
  });

  it('#4: lone surrogates in names are neutralised and downloads still work', async () => {
    const ctx = await setup({ MAX_SINGLE_UPLOAD_BYTES: String(100 * MIB) });
    const init = await ctx.as(ctx.a).post('/uploads/initiate', {
      fileName: 'a\ud800b.jpg',
      sizeBytes: JPEG.length,
      mimeType: 'image/jpeg',
      checksumSha256: sha(JPEG),
    });
    ctx.stores.storage.put(init.body.data.fields.key, JPEG);
    const f = (await ctx.as(ctx.a).post(`/uploads/${init.body.data.uploadId}/complete`)).body.data
      .file;
    expect(f.name).toBe('a�b.jpg');
    expect((await ctx.as(ctx.a).get(`/files/${f.id}/download`)).status).toBe(302);
  });
});
