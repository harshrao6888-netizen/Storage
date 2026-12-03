import type { RequestHandler } from 'express';
import { getAuth } from '../middlewares/authenticate.ts';
import { newProfile } from '../repositories/userRepository.ts';
import type { AppServices } from '../services/index.ts';
import type { ApiSuccessBody } from '../types/api.ts';

export interface StorageSummary {
  limitBytes: number;
  usedBytes: number;
  reservedBytes: number;
  availableBytes: number;
  breakdown: {
    photoBytes: number;
    videoBytes: number;
    documentBytes: number;
    otherBytes: number;
    trashBytes: number;
  };
}

/** GET /storage: the caller's own quota. The userId comes only from the session. */
export function getStorage(services: AppServices): RequestHandler {
  return async (req, res) => {
    const { userId, email } = getAuth(req);
    const p =
      (await services.users.getProfile(userId)) ??
      newProfile(
        userId,
        email,
        services.authConfig.defaultStorageLimitBytes,
        new Date().toISOString(),
      );
    const body: ApiSuccessBody<StorageSummary> = {
      data: {
        limitBytes: p.storageLimitBytes,
        usedBytes: p.storageUsedBytes,
        reservedBytes: p.storageReservedBytes,
        availableBytes: Math.max(0, p.storageLimitBytes - p.allocatedBytes),
        breakdown: {
          photoBytes: p.photoBytes,
          videoBytes: p.videoBytes,
          documentBytes: p.documentBytes,
          otherBytes: p.otherBytes,
          trashBytes: p.trashBytes,
        },
      },
    };
    res.json(body);
  };
}
