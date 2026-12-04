import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { getAuth } from '../middlewares/authenticate.ts';
import { toFileDto } from '../services/fileService.ts';
import type { AppServices } from '../services/index.ts';
import type { ApiErrorBody, ApiSuccessBody } from '../types/api.ts';
import {
  emptyBodySchema,
  initiateUploadSchema,
  listFilesQuerySchema,
  presignPartsSchema,
  thumbnailSchema,
} from '../validators/uploads.ts';

/** Per-user ceiling on new uploads (keyed by the authenticated user, not IP). */
function uploadRateLimit() {
  return rateLimit({
    windowMs: 15 * 60_000,
    limit: 1000,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req: Request) => `user:${req.auth?.userId ?? 'anonymous'}`,
    handler: (req: Request, res) => {
      const body: ApiErrorBody = {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many uploads started. Please wait a little.',
          requestId: String(req.id ?? ''),
        },
      };
      res.status(429).json(body);
    },
  });
}

/** Uploads: metadata and authorization only; file bytes go browser → S3 directly. */
export function createUploadRouter(services: AppServices): Router {
  const router = Router();
  const { uploadService } = services;

  router.get('/policy', (_req, res) => {
    res.json({ data: uploadService.policy() });
  });

  router.post('/initiate', uploadRateLimit(), async (req, res) => {
    const input = initiateUploadSchema.parse(req.body ?? {});
    const result = await uploadService.initiate(getAuth(req).userId, input);
    res.status(201).json({ data: result });
  });

  // Multipart: presign a small batch of parts just in time (URLs are never stored).
  router.post('/:id/parts/presign', async (req, res) => {
    const { parts } = presignPartsSchema.parse(req.body ?? {});
    res.json({
      data: await uploadService.presignParts(getAuth(req).userId, String(req.params.id), parts),
    });
  });

  router.post('/:id/complete', async (req, res) => {
    emptyBodySchema.parse(req.body ?? {});
    const file = await uploadService.complete(getAuth(req).userId, String(req.params.id));
    const body: ApiSuccessBody<{ file: ReturnType<typeof toFileDto> }> = {
      data: { file: toFileDto(file) },
    };
    res.json(body);
  });

  router.post('/:id/abort', async (req, res) => {
    emptyBodySchema.parse(req.body ?? {});
    await uploadService.abort(getAuth(req).userId, String(req.params.id));
    res.json({ data: { status: 'ABORTED' } });
  });

  router.get('/:id/status', async (req, res) => {
    res.json({ data: await uploadService.status(getAuth(req).userId, String(req.params.id)) });
  });

  return router;
}

export function createFileRouter(services: AppServices): Router {
  const router = Router();
  const { fileService } = services;

  router.get('/', async (req, res) => {
    const { cursor, ...query } = listFilesQuerySchema.parse(req.query);
    const page = await fileService.list(getAuth(req).userId, query, cursor);
    res.json({ data: page.items, meta: page.nextCursor ? { nextCursor: page.nextCursor } : {} });
  });

  router.get('/:id', async (req, res) => {
    const file = await fileService.getAvailable(getAuth(req).userId, String(req.params.id));
    res.json({ data: toFileDto(file) });
  });

  // 302 to a short-lived presigned URL. The URL is never stored, logged or returned in JSON;
  // the response itself is no-store and sent with Referrer-Policy: no-referrer.
  router.get('/:id/preview', async (req, res) => {
    res.redirect(302, await fileService.previewUrl(getAuth(req).userId, String(req.params.id)));
  });

  router.get('/:id/thumbnail', async (req, res) => {
    res.redirect(302, await fileService.thumbnailUrl(getAuth(req).userId, String(req.params.id)));
  });

  router.post('/:id/thumbnail', async (req, res) => {
    const input = thumbnailSchema.parse(req.body ?? {});
    const post = await fileService.initiateThumbnail(
      getAuth(req).userId,
      String(req.params.id),
      input,
    );
    res.json({ data: post });
  });

  router.post('/:id/thumbnail/complete', async (req, res) => {
    emptyBodySchema.parse(req.body ?? {});
    res.json({
      data: await fileService.completeThumbnail(getAuth(req).userId, String(req.params.id)),
    });
  });

  router.get('/:id/download', async (req, res) => {
    res.redirect(302, await fileService.downloadUrl(getAuth(req).userId, String(req.params.id)));
  });

  return router;
}
