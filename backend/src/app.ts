import express, { type Express, type Router } from 'express';
import type { Logger } from 'pino';
import type { AppConfig } from './config/env.ts';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.ts';
import { apiRateLimit } from './middlewares/rateLimit.ts';
import { requestLogger } from './middlewares/requestLogger.ts';
import { corsPolicy, noStore, requestTimeout, securityHeaders } from './middlewares/security.ts';
import { createApiRouter } from './routes/index.ts';
import type { AppServices } from './services/index.ts';

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
  services: AppServices;
  /** Override for the /api/v1 routes (used by tests to exercise the middleware chain). */
  apiRouter?: Router;
}

export const JSON_BODY_LIMIT = '32kb';

export function createApp({ config, logger, services, apiRouter }: AppDependencies): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('trust proxy', config.trustProxy);
  // Flat query strings only: blocks nested-object/array injection via ?a[b]=c.
  app.set('query parser', 'simple');

  app.use(requestLogger(logger));
  app.use(securityHeaders(config));
  app.use(corsPolicy(config));

  const api = express.Router();
  api.use(noStore);
  api.use(apiRateLimit(config));
  api.use(requestTimeout(config.requestTimeoutMs));
  // Metadata only: file bytes go directly browser <-> S3 and never through this server.
  api.use(express.json({ limit: JSON_BODY_LIMIT, strict: true, type: 'application/json' }));
  api.use(apiRouter ?? createApiRouter(services));

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
