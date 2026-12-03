import type { RequestHandler } from 'express';
import type { ApiSuccessBody } from '../types/api.ts';

/**
 * Public liveness probe. Deliberately reveals nothing about configuration, versions,
 * dependencies, buckets or regions.
 */
export const getHealth: RequestHandler = (_req, res) => {
  const body: ApiSuccessBody<{ status: 'ok' }> = { data: { status: 'ok' } };
  res.status(200).json(body);
};
