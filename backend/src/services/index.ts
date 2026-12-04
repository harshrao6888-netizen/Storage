import type { S3Client } from '@aws-sdk/client-s3';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { Logger } from 'pino';
import type { AuthConfig } from '../config/auth.ts';
import type { AppConfig } from '../config/env.ts';
import { DynamoUploadStore } from '../repositories/uploadRepository.ts';
import { DriveService } from './driveService.ts';
import { FileService } from './fileService.ts';
import { S3ObjectStorage } from './objectStorage.ts';
import { UploadService } from './uploadService.ts';
import { DynamoAuditLog, type AuditLog } from '../repositories/auditRepository.ts';
import { DynamoMetadataStore, type MetadataStore } from '../repositories/metadataRepository.ts';
import { DynamoSessionStore } from '../repositories/sessionRepository.ts';
import { DynamoUserStore, type UserStore } from '../repositories/userRepository.ts';
import { AuthService, createCognitoIdTokenVerifier } from './authService.ts';
import { SessionService } from './sessionService.ts';

/** Everything route handlers depend on. Injected so tests can substitute fakes. */
export interface AppServices {
  authConfig: AuthConfig;
  authService: AuthService;
  sessions: SessionService;
  users: UserStore;
  audit: AuditLog;
  metadata: MetadataStore;
  uploadService: UploadService;
  fileService: FileService;
  driveService: DriveService;
}

export function createServices(
  config: AppConfig,
  authConfig: AuthConfig,
  db: DynamoDBDocumentClient,
  s3: S3Client,
  logger: Logger,
): AppServices {
  const table = authConfig.tableName;
  const users = new DynamoUserStore(db, table);
  const audit = new DynamoAuditLog(db, table);
  const metadata = new DynamoMetadataStore(db, table);
  const storage = new S3ObjectStorage(s3, config.s3.bucketName);
  const fileService = new FileService({
    config,
    metadata,
    storage,
    cursorKey: authConfig.cursorKey,
  });
  return {
    authConfig,
    authService: new AuthService(authConfig, createCognitoIdTokenVerifier(authConfig)),
    sessions: new SessionService(new DynamoSessionStore(db, table), authConfig),
    users,
    audit,
    metadata,
    uploadService: new UploadService({
      config,
      uploads: new DynamoUploadStore(db, table),
      metadata,
      users,
      audit,
      storage,
      defaultLimitBytes: authConfig.defaultStorageLimitBytes,
      log: (event, fields) => logger.warn({ event, ...fields }, event),
    }),
    fileService,
    driveService: new DriveService({
      config,
      metadata,
      storage,
      audit,
      files: fileService,
      cursorKey: authConfig.cursorKey,
      log: (event, fields) => logger.warn({ event, ...fields }, event),
    }),
  };
}
