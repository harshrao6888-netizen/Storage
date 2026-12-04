import { Router } from 'express';
import { createAuthRouter } from '../controllers/authController.ts';
import {
  createFileOrganisationRouter,
  createFolderRouter,
  createTrashRouter,
  createViewsRouter,
} from '../controllers/driveController.ts';
import { createFileRouter, createUploadRouter } from '../controllers/fileController.ts';
import { getHealth } from '../controllers/healthController.ts';
import { getStorage } from '../controllers/storageController.ts';
import { requireAuth, requireCsrf } from '../middlewares/authenticate.ts';
import type { AppServices } from '../services/index.ts';

/**
 * /api/v1 router.
 *
 * Public: /health and /auth/login + /auth/callback (the OAuth round trip).
 * Everything else sits behind requireAuth + requireCsrf. Because the protected router is mounted
 * without a path, unknown routes also answer 401 to unauthenticated callers (no route
 * enumeration) and 404 only to authenticated ones.
 */
export function createApiRouter(services: AppServices): Router {
  const router = Router();
  router.get('/health', getHealth);
  router.use('/auth', createAuthRouter(services));

  const protectedRoutes = Router();
  protectedRoutes.use(
    requireAuth(services.sessions),
    requireCsrf(services.sessions, services.authConfig),
  );
  protectedRoutes.get('/storage', getStorage(services));
  protectedRoutes.use('/uploads', createUploadRouter(services));
  protectedRoutes.use('/files', createFileRouter(services), createFileOrganisationRouter(services));
  protectedRoutes.use('/folders', createFolderRouter(services));
  protectedRoutes.use('/trash', createTrashRouter(services));
  protectedRoutes.use(createViewsRouter(services));

  router.use(protectedRoutes);
  return router;
}
