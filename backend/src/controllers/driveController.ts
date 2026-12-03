import { Router } from 'express';
import { getAuth } from '../middlewares/authenticate.ts';
import type { AppServices } from '../services/index.ts';
import { emptyBodySchema } from '../validators/uploads.ts';
import {
  contentsQuerySchema,
  createFolderSchema,
  listFoldersQuerySchema,
  pageQuerySchema,
  permanentDeleteSchema,
  searchQuerySchema,
  updateFileSchema,
  updateFolderSchema,
} from '../validators/drive.ts';

const page = <T>(items: T[], nextCursor?: string) => ({
  data: items,
  meta: nextCursor ? { nextCursor } : {},
});

export function createFolderRouter({ driveService }: AppServices): Router {
  const router = Router();

  router.post('/', async (req, res) => {
    const input = createFolderSchema.parse(req.body ?? {});
    res.status(201).json({ data: await driveService.createFolder(getAuth(req).userId, input) });
  });

  router.get('/', async (req, res) => {
    const { parentId } = listFoldersQuerySchema.parse(req.query);
    res.json({ data: await driveService.listFolders(getAuth(req).userId, parentId) });
  });

  router.get('/:id', async (req, res) => {
    res.json({ data: await driveService.getFolder(getAuth(req).userId, String(req.params.id)) });
  });

  // `:id` may be ROOT for the top level of My Drive.
  router.get('/:id/contents', async (req, res) => {
    const q = contentsQuerySchema.parse(req.query);
    const r = await driveService.contents(getAuth(req).userId, String(req.params.id), q);
    res.json({
      data: { folder: r.folder, breadcrumbs: r.breadcrumbs, folders: r.folders, files: r.files },
      meta: r.nextCursor ? { nextCursor: r.nextCursor } : {},
    });
  });

  router.patch('/:id', async (req, res) => {
    const patch = updateFolderSchema.parse(req.body ?? {});
    res.json({
      data: await driveService.updateFolder(getAuth(req).userId, String(req.params.id), patch),
    });
  });

  router.delete('/:id', async (req, res) => {
    await driveService.trashFolder(getAuth(req).userId, String(req.params.id));
    res.json({ data: { trashed: true } });
  });

  return router;
}

/** File organisation routes, mounted alongside the Phase 3 file routes under /files. */
export function createFileOrganisationRouter({ driveService }: AppServices): Router {
  const router = Router();

  router.patch('/:id', async (req, res) => {
    const patch = updateFileSchema.parse(req.body ?? {});
    res.json({
      data: await driveService.updateFile(getAuth(req).userId, String(req.params.id), patch),
    });
  });

  router.delete('/:id', async (req, res) => {
    await driveService.trashFile(getAuth(req).userId, String(req.params.id));
    res.json({ data: { trashed: true } });
  });

  return router;
}

export function createTrashRouter({ driveService }: AppServices): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { limit, cursor } = pageQuerySchema.parse(req.query);
    const r = await driveService.listTrash(getAuth(req).userId, limit, cursor);
    res.json(page(r.items, r.nextCursor));
  });

  router.post('/:id/restore', async (req, res) => {
    emptyBodySchema.parse(req.body ?? {});
    res.json({ data: await driveService.restore(getAuth(req).userId, String(req.params.id)) });
  });

  router.delete('/:id/permanent', async (req, res) => {
    permanentDeleteSchema.parse(req.body ?? {});
    res.json({
      data: await driveService.deletePermanently(getAuth(req).userId, String(req.params.id)),
    });
  });

  return router;
}

export function createViewsRouter({ driveService }: AppServices): Router {
  const router = Router();

  router.get('/search', async (req, res) => {
    const q = searchQuerySchema.parse(req.query);
    const r = await driveService.search(getAuth(req).userId, q);
    res.json(page(r.items, r.nextCursor));
  });

  router.get('/recent', async (req, res) => {
    const { limit, cursor } = pageQuerySchema.parse(req.query);
    const r = await driveService.recent(getAuth(req).userId, limit, cursor);
    res.json(page(r.items, r.nextCursor));
  });

  router.get('/starred', async (req, res) => {
    const { limit, cursor } = pageQuerySchema.parse(req.query);
    const r = await driveService.starred(getAuth(req).userId, limit, cursor);
    res.json(page(r.items, r.nextCursor));
  });

  return router;
}
