import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.ts';
import { DynamoMetadataStore } from '../../src/repositories/metadataRepository.ts';
import { DynamoUploadStore } from '../../src/repositories/uploadRepository.ts';
import { DynamoUserStore } from '../../src/repositories/userRepository.ts';
import { AuthService } from '../../src/services/authService.ts';
import { DriveService } from '../../src/services/driveService.ts';
import { FileService } from '../../src/services/fileService.ts';
import type { AppServices } from '../../src/services/index.ts';
import { SessionService } from '../../src/services/sessionService.ts';
import { UploadService } from '../../src/services/uploadService.ts';
import {
  APP_ORIGIN,
  FakeObjectStorage,
  MemoryAuditLog,
  MemorySessionStore,
  memoryLogger,
  signIn,
  testAuthConfig,
  testConfig,
  USER_A,
  USER_B,
} from '../helpers.ts';
import { createLocalTable } from './table.ts';

/**
 * Phase 4 end-to-end through HTTP with the REAL DynamoDB repositories (DynamoDB Local) and a fake
 * S3. Covers folders, rename/move/star, trash cascade, restore, permanent delete, search, views,
 * quota counters and cross-user isolation.
 */

const table = createLocalTable();
const storage = new FakeObjectStorage();
const config = testConfig({ S3_KEY_PREFIX: 'dev/' });
const authConfig = testAuthConfig();
const users = new DynamoUserStore(table.db, table.name);
const metadata = new DynamoMetadataStore(table.db, table.name);
const audit = new MemoryAuditLog();
const fileService = new FileService({ config, metadata, storage, cursorKey: authConfig.cursorKey });
const services: AppServices = {
  authConfig,
  authService: new AuthService(authConfig, { verify: () => Promise.reject(new Error('unused')) }),
  sessions: new SessionService(new MemorySessionStore(), authConfig),
  users,
  audit,
  metadata,
  uploadService: new UploadService({
    config,
    uploads: new DynamoUploadStore(table.db, table.name),
    metadata,
    users,
    audit,
    storage,
    defaultLimitBytes: authConfig.defaultStorageLimitBytes,
  }),
  fileService,
  driveService: new DriveService({
    config,
    metadata,
    storage,
    audit,
    files: fileService,
    cursorKey: authConfig.cursorKey,
  }),
};
const app = createApp({ config, logger: memoryLogger('silent').logger, services });

type Who = Awaited<ReturnType<typeof signIn>>;
let A: Who;
let B: Who;

const as = (who: Who) => ({
  get: (path: string) => request(app).get(`/api/v1${path}`).set('Cookie', who.cookie),
  send: (method: 'post' | 'patch' | 'delete', path: string, body: object = {}) => {
    const agent = request(app);
    return agent[method](`/api/v1${path}`)
      .set('Cookie', who.cookie)
      .set('Origin', APP_ORIGIN)
      .set('X-CSRF-Token', who.csrfToken)
      .send(body);
  },
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(996, 1)]); // 1000 B
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(491, 2)]); // 500 B

async function upload(who: Who, fileName: string, bytes: Buffer, folderId = 'ROOT') {
  const init = await as(who).send('post', '/uploads/initiate', {
    fileName,
    sizeBytes: bytes.length,
    mimeType: '',
    checksumSha256: createHash('sha256').update(bytes).digest('base64'),
    folderId,
  });
  expect(init.status, JSON.stringify(init.body)).toBe(201);
  storage.put(init.body.data.fields.key, bytes);
  const done = await as(who).send('post', `/uploads/${init.body.data.uploadId}/complete`);
  expect(done.status).toBe(200);
  return done.body.data.file as { id: string; name: string; folderId: string };
}

async function folder(who: Who, name: string, parentId = 'ROOT') {
  const res = await as(who).send('post', '/folders', { name, parentId });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data as { id: string; name: string; parentId: string };
}

const storageOf = async (who: Who) => (await as(who).get('/storage')).body.data;
const names = (res: request.Response) =>
  (res.body.data as { name: string }[]).map((i) => i.name).sort();

beforeAll(async () => {
  await table.create();
  A = await signIn(services, USER_A);
  B = await signIn(services, USER_B);
});

afterAll(() => table.destroy());

describe('folders', () => {
  it('creates nested folders and returns contents with breadcrumbs', async () => {
    const travel = await folder(A, 'Travel');
    const japan = await folder(A, 'Japan', travel.id);
    const kyoto = await folder(A, 'Kyoto', japan.id);
    await upload(A, 'temple.jpg', JPEG, kyoto.id);

    const root = await as(A).get('/folders/ROOT/contents');
    expect(root.body.data.folder).toBeNull();
    expect(root.body.data.folders.map((f: { name: string }) => f.name)).toContain('Travel');

    const view = await as(A).get(`/folders/${kyoto.id}/contents`);
    expect(view.status).toBe(200);
    expect(view.body.data.breadcrumbs.map((b: { name: string }) => b.name)).toEqual([
      'Travel',
      'Japan',
      'Kyoto',
    ]);
    expect(view.body.data.files.map((f: { name: string }) => f.name)).toEqual(['temple.jpg']);
    expect(view.body.data.folders).toEqual([]);
  });

  it('prevents circular moves and moving into missing or foreign folders', async () => {
    const outer = await folder(A, 'Outer');
    const inner = await folder(A, 'Inner', outer.id);
    const deep = await folder(A, 'Deep', inner.id);

    for (const target of [outer.id, inner.id, deep.id]) {
      const res = await as(A).send('patch', `/folders/${outer.id}`, { parentId: target });
      expect(res.status).toBe(409);
    }
    expect(
      (
        await as(A).send('patch', `/folders/${outer.id}`, {
          parentId: '11111111-1111-4111-8111-111111111111',
        })
      ).status,
    ).toBe(404);
    const foreign = await folder(B, 'B-folder');
    expect(
      (await as(A).send('patch', `/folders/${outer.id}`, { parentId: foreign.id })).status,
    ).toBe(404);

    // A legal move: Deep → top level.
    const moved = await as(A).send('patch', `/folders/${deep.id}`, {
      parentId: 'ROOT',
      name: 'Deep (moved)',
    });
    expect(moved.status).toBe(200);
    expect(moved.body.data).toMatchObject({ parentId: 'ROOT', name: 'Deep (moved)' });
    const innerView = await as(A).get(`/folders/${inner.id}/contents`);
    expect(innerView.body.data.folders).toEqual([]);
  });

  it('rejects invalid names and unknown fields', async () => {
    expect((await as(A).send('post', '/folders', { name: '...', parentId: 'ROOT' })).status).toBe(
      400,
    );
    expect(
      (await as(A).send('post', '/folders', { name: 'x', parentId: 'ROOT', userId: USER_B }))
        .status,
    ).toBe(400);
    expect((await as(A).send('post', '/folders', { name: 'x', parentId: '../..' })).status).toBe(
      400,
    );
  });
});

describe('file organisation', () => {
  it('renames (keeping the extension), moves and stars files', async () => {
    const dest = await folder(A, 'Organised');
    const f = await upload(A, 'IMG_0001.jpg', JPEG);

    let res = await as(A).send('patch', `/files/${f.id}`, { name: 'Beach sunset' });
    expect(res.body.data.name).toBe('Beach sunset.jpg');
    res = await as(A).send('patch', `/files/${f.id}`, { name: 'evil.html' });
    expect(res.body.data.name).toBe('evil.html.jpg');

    res = await as(A).send('patch', `/files/${f.id}`, { folderId: dest.id, isStarred: true });
    expect(res.body.data).toMatchObject({ folderId: dest.id, isStarred: true });
    expect(
      (await as(A).get(`/folders/${dest.id}/contents`)).body.data.files.map(
        (x: { id: string }) => x.id,
      ),
    ).toEqual([f.id]);
    expect((await as(A).get('/starred')).body.data.map((x: { id: string }) => x.id)).toContain(
      f.id,
    );
    expect((await as(A).get('/recent')).body.data[0].id).toBe(f.id);

    await as(A).send('patch', `/files/${f.id}`, { isStarred: false });
    expect((await as(A).get('/starred')).body.data.map((x: { id: string }) => x.id)).not.toContain(
      f.id,
    );
  });

  it('rejects mass assignment and empty patches', async () => {
    const f = await upload(A, 'strict.jpg', JPEG);
    for (const body of [
      {},
      { userId: USER_B },
      { uploadStatus: 'PENDING' },
      { s3Key: 'x' },
      { deletedAt: null },
      { sizeBytes: 1 },
    ]) {
      expect((await as(A).send('patch', `/files/${f.id}`, body)).status).toBe(400);
    }
  });

  it('filters files by upload date', async () => {
    await upload(A, 'dated.jpg', JPEG);
    const today = new Date().toISOString().slice(0, 10);
    const hit = await as(A).get(`/files?sort=date&from=${today}&to=${today}&limit=100`);
    expect(hit.status).toBe(200);
    expect(names(hit)).toContain('dated.jpg');
    const miss = await as(A).get('/files?sort=date&from=2001-01-01&to=2001-12-31');
    expect(miss.body.data).toEqual([]);
    expect((await as(A).get('/files?sort=name&from=2001-01-01&to=2001-12-31')).status).toBe(400);
    expect((await as(A).get('/files?sort=date&from=2001-02-30&to=2001-12-31')).status).toBe(400);
  });
});

describe('trash, restore and permanent delete', () => {
  it('trashing a folder hides everything inside it everywhere, and restore brings it back', async () => {
    const before = await storageOf(A);
    const album = await folder(A, 'Album');
    const sub = await folder(A, 'Sub', album.id);
    const p1 = await upload(A, 'album-photo.jpg', JPEG, album.id);
    const p2 = await upload(A, 'sub-photo.jpg', JPEG, sub.id);
    const d1 = await upload(A, 'sub-doc.pdf', PDF, sub.id);

    expect((await as(A).send('delete', `/folders/${album.id}`)).status).toBe(200);

    // Gone from every view.
    for (const id of [p1.id, p2.id, d1.id])
      expect((await as(A).get(`/files/${id}`)).status).toBe(404);
    expect((await as(A).get(`/folders/${sub.id}/contents`)).status).toBe(404);
    const photos = await as(A).get('/files?category=photo&limit=100');
    expect(names(photos)).not.toContain('sub-photo.jpg');
    expect(names(await as(A).get('/search?q=sub-'))).toEqual([]);

    // Trash shows only the folder itself.
    const trash = await as(A).get('/trash');
    const entry = trash.body.data.find((t: { id: string }) => t.id === album.id);
    expect(entry).toMatchObject({ type: 'folder', name: 'Album', originalParentId: 'ROOT' });
    expect(trash.body.data.find((t: { id: string }) => t.id === p2.id)).toBeUndefined();

    // Counters: bytes moved from categories into trash; used unchanged.
    const during = await storageOf(A);
    expect(during.usedBytes).toBe(before.usedBytes + 2500);
    expect(during.breakdown.trashBytes - before.breakdown.trashBytes).toBe(2500);
    expect(during.breakdown.photoBytes).toBe(before.breakdown.photoBytes);

    // Repeating the trash call resumes/is idempotent.
    expect((await as(A).send('delete', `/folders/${album.id}`)).status).toBe(200);

    const restored = await as(A).send('post', `/trash/${album.id}/restore`);
    expect(restored.body.data).toEqual({ type: 'folder', restoredTo: 'ROOT' });
    expect((await as(A).get(`/files/${p2.id}`)).status).toBe(200);
    expect((await as(A).get(`/folders/${sub.id}/contents`)).body.data.files).toHaveLength(2);
    const after = await storageOf(A);
    expect(after.breakdown.trashBytes).toBe(before.breakdown.trashBytes);
    expect(after.breakdown.photoBytes).toBe(before.breakdown.photoBytes + 2000);
    expect(after.breakdown.documentBytes).toBe(before.breakdown.documentBytes + 500);
  });

  it('restores a file to My Drive when its original folder is gone', async () => {
    const box = await folder(A, 'Box');
    const f = await upload(A, 'orphan.jpg', JPEG, box.id);
    await as(A).send('delete', `/files/${f.id}`);
    await as(A).send('delete', `/folders/${box.id}`);
    const res = await as(A).send('post', `/trash/${f.id}/restore`);
    expect(res.body.data).toEqual({ type: 'file', restoredTo: 'ROOT' });
    expect((await as(A).get(`/files/${f.id}`)).body.data.folderId).toBe('ROOT');
  });

  it('permanently deletes only with confirmation, removes objects, and reports retained versions honestly', async () => {
    const before = await storageOf(A);
    const junk = await folder(A, 'Junk');
    const f1 = await upload(A, 'junk1.jpg', JPEG, junk.id);
    const f2 = await upload(A, 'junk2.pdf', PDF, junk.id);
    await as(A).send('delete', `/folders/${junk.id}`);

    expect((await as(A).send('delete', `/trash/${junk.id}/permanent`, {})).status).toBe(400);
    expect(
      (await as(A).send('delete', `/trash/${junk.id}/permanent`, { confirm: 'yes' })).status,
    ).toBe(400);
    // Items not in trash (or not top-level entries) cannot be permanently deleted.
    expect(
      (await as(A).send('delete', `/trash/${f1.id}/permanent`, { confirm: true })).status,
    ).toBe(404);

    const res = await as(A).send('delete', `/trash/${junk.id}/permanent`, { confirm: true });
    expect(res.status).toBe(200);
    // FakeObjectStorage reports a version id, i.e. a versioned bucket.
    expect(res.body.data).toEqual({ deletedFiles: 2, deletedFolders: 1, versionsRetained: true });
    expect(storage.deleted).toEqual(
      expect.arrayContaining([
        `dev/users/${USER_A}/originals/${f1.id}`,
        `dev/users/${USER_A}/originals/${f2.id}`,
        // Thumbnails are always removed with their file (even unverified leftovers).
        `dev/users/${USER_A}/thumbnails/${f1.id}.webp`,
        `dev/users/${USER_A}/thumbnails/${f2.id}.webp`,
      ]),
    );
    expect(
      (await as(A).get('/trash')).body.data.find((t: { id: string }) => t.id === junk.id),
    ).toBeUndefined();
    const after = await storageOf(A);
    expect(after.usedBytes).toBe(before.usedBytes);
    expect(after.breakdown.trashBytes).toBe(before.breakdown.trashBytes);
    // Gone for good from the app.
    expect((await as(A).send('post', `/trash/${junk.id}/restore`)).status).toBe(404);
  });
});

describe('search', () => {
  it('finds files and folders by substring, case-insensitively, with category filter', async () => {
    await folder(A, 'Wedding Album');
    await upload(A, 'WEDDING-cake.jpg', JPEG);
    await upload(A, 'wedding-plan.pdf', PDF);
    const all = await as(A).get('/search?q=wedding&limit=100');
    expect(all.status).toBe(200);
    const kinds = all.body.data
      .map((i: { type: string; name: string }) => `${i.type}:${i.name}`)
      .sort();
    expect(kinds).toEqual([
      'file:WEDDING-cake.jpg',
      'file:wedding-plan.pdf',
      'folder:Wedding Album',
    ]);
    const docs = await as(A).get('/search?q=wedding&category=document');
    expect(names(docs)).toEqual(['wedding-plan.pdf']);
    expect((await as(A).get('/search?q=')).status).toBe(400);
    expect((await as(A).get(`/search?q=${'x'.repeat(101)}`)).status).toBe(400);
  });
});

describe('cross-user isolation (IDOR)', () => {
  it("user B cannot see, change, trash, restore or delete user A's items", async () => {
    const secretFolder = await folder(A, 'Private');
    const secret = await upload(A, 'private-photo.jpg', JPEG, secretFolder.id);
    const trashed = await upload(A, 'trashed.jpg', JPEG);
    await as(A).send('delete', `/files/${trashed.id}`);

    const attempts: [string, () => request.Test][] = [
      ['get file', () => as(B).get(`/files/${secret.id}`)],
      ['contents', () => as(B).get(`/folders/${secretFolder.id}/contents`)],
      ['get folder', () => as(B).get(`/folders/${secretFolder.id}`)],
      ['rename file', () => as(B).send('patch', `/files/${secret.id}`, { name: 'pwned' })],
      ['star file', () => as(B).send('patch', `/files/${secret.id}`, { isStarred: true })],
      ['trash file', () => as(B).send('delete', `/files/${secret.id}`)],
      ['rename folder', () => as(B).send('patch', `/folders/${secretFolder.id}`, { name: 'x' })],
      ['trash folder', () => as(B).send('delete', `/folders/${secretFolder.id}`)],
      ['restore', () => as(B).send('post', `/trash/${trashed.id}/restore`)],
      [
        'permanent',
        () => as(B).send('delete', `/trash/${trashed.id}/permanent`, { confirm: true }),
      ],
      [
        'subfolder in A',
        () => as(B).send('post', '/folders', { name: 'x', parentId: secretFolder.id }),
      ],
      [
        'upload into A',
        () =>
          as(B).send('post', '/uploads/initiate', {
            fileName: 'x.jpg',
            sizeBytes: 10,
            mimeType: '',
            checksumSha256: 'A'.repeat(43) + '=',
            folderId: secretFolder.id,
          }),
      ],
    ];
    for (const [label, attempt] of attempts) {
      const res = await attempt();
      expect(res.status, label).toBe(404);
    }

    // B's views never include A's data.
    expect(names(await as(B).get('/search?q=private'))).toEqual([]);
    expect(
      (await as(B).get('/trash')).body.data.find((t: { id: string }) => t.id === trashed.id),
    ).toBeUndefined();
    expect(
      (await as(B).get('/recent')).body.data.find((f: { id: string }) => f.id === secret.id),
    ).toBeUndefined();

    // And A's data is untouched.
    expect((await as(A).get(`/files/${secret.id}`)).body.data.name).toBe('private-photo.jpg');
  });
});

describe('security review regressions (transactional)', () => {
  it('#5: an upload finishing after its folder was trashed lands in My Drive, not an orphan', async () => {
    const box = await folder(A, 'Vanishing');
    const init = await as(A).send('post', '/uploads/initiate', {
      fileName: 'late.jpg',
      sizeBytes: JPEG.length,
      mimeType: '',
      checksumSha256: createHash('sha256').update(JPEG).digest('base64'),
      folderId: box.id,
    });
    storage.put(init.body.data.fields.key, JPEG);
    await as(A).send('delete', `/folders/${box.id}`); // trashed while the upload is in flight
    const done = await as(A).send('post', `/uploads/${init.body.data.uploadId}/complete`);
    expect(done.status).toBe(200);
    expect(done.body.data.file.folderId).toBe('ROOT');
    expect((await as(A).get(`/files/${done.body.data.file.id}`)).body.data.folderId).toBe('ROOT');
  });

  it('#5: moving a file or creating a folder inside a trashed folder is refused', async () => {
    const gone = await folder(A, 'Gone');
    const f = await upload(A, 'mover.jpg', JPEG);
    await as(A).send('delete', `/folders/${gone.id}`);
    expect((await as(A).send('patch', `/files/${f.id}`, { folderId: gone.id })).status).toBe(404);
    expect((await as(A).send('post', '/folders', { name: 'x', parentId: gone.id })).status).toBe(
      404,
    );
  });

  it('#6: a move that would push a subtree beyond 50 levels is refused', async () => {
    let parent = 'ROOT';
    for (let i = 0; i < 48; i++) parent = (await folder(A, `d${i}`, parent)).id; // depth 48
    const top = await folder(A, 'tree');
    const mid = await folder(A, 'mid', top.id);
    await folder(A, 'leaf', mid.id); // subtree height 3
    const res = await as(A).send('patch', `/folders/${top.id}`, { parentId: parent });
    expect(res.status).toBe(409); // 48 + 3 > 50
    const shallow = await folder(A, 'single');
    expect((await as(A).send('patch', `/folders/${shallow.id}`, { parentId: parent })).status).toBe(
      200,
    ); // 49
  }, 60_000);

  it('S2: two opposite concurrent folder moves cannot both succeed (no cycle)', async () => {
    for (let round = 0; round < 5; round++) {
      const x = await folder(A, `X${round}`);
      const y = await folder(A, `Y${round}`);
      const [r1, r2] = await Promise.all([
        as(A).send('patch', `/folders/${x.id}`, { parentId: y.id }),
        as(A).send('patch', `/folders/${y.id}`, { parentId: x.id }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      expect(statuses[0]).toBe(200);
      expect(statuses[1]).toBe(409);
      // Both folders remain reachable (no cycle).
      expect((await as(A).get(`/folders/${x.id}`)).status).toBe(200);
      expect((await as(A).get(`/folders/${y.id}`)).status).toBe(200);
    }
  });
});
