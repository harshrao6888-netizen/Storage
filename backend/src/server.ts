import { createApp } from './app.ts';
import { loadAuthConfig, type AuthConfig } from './config/auth.ts';
import { createS3Client } from './config/aws.ts';
import { createDynamoDocClient } from './config/dynamo.ts';
import { ConfigError, loadConfig, type AppConfig } from './config/env.ts';
import { createServices } from './services/index.ts';
import { createLogger } from './utils/logger.ts';

let config: AppConfig;
let authConfig: AuthConfig;
try {
  config = loadConfig();
  // Fail closed: the API never starts without complete authentication configuration.
  authConfig = loadAuthConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    // Message lists variable names and rules only (no values).
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
  throw err;
}

const logger = createLogger(config.logLevel);

if (config.isProduction && config.aws.usesStaticCredentials) {
  logger.warn(
    'Long-lived AWS access keys detected in the environment. Production must use an IAM role.',
  );
}

const services = createServices(
  config,
  authConfig,
  createDynamoDocClient(config),
  createS3Client(config),
  logger,
);
const app = createApp({ config, logger, services });

const server = app.listen(config.port, config.host, () => {
  logger.info({ host: config.host, port: config.port, env: config.nodeEnv }, 'API listening');
});

// Server-level timeouts (slowloris / hung-connection protection).
server.headersTimeout = 15_000;
server.requestTimeout = config.requestTimeoutMs + 5_000;
server.keepAliveTimeout = 5_000;
server.maxRequestsPerSocket = 1000;

server.on('error', (err) => {
  logger.fatal({ err: { type: err.name } }, 'server failed to start');
  process.exit(1);
});

function shutdown(signal: string): void {
  logger.info({ signal }, 'shutting down');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
