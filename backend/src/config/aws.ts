import { S3Client } from '@aws-sdk/client-s3';
import type { AppConfig } from './env.ts';

/**
 * S3 client using the AWS SDK v3 default credential provider chain.
 *
 * - Local development: credentials come from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY in the
 *   process environment (loaded from backend/.env by `node --env-file`).
 * - EC2 production: temporary credentials come from the attached IAM instance role (IMDSv2).
 *
 * Credentials are intentionally NOT passed explicitly here.
 */
export function createS3Client(config: AppConfig): S3Client {
  return new S3Client({
    region: config.aws.region,
    maxAttempts: 3,
    // Only add checksums where S3 requires them: keeps presigned URLs free of extra
    // checksum parameters. Upload integrity is enforced explicitly with SHA-256 instead.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: {
      connectionTimeout: 3_000,
      requestTimeout: 10_000,
    },
  });
}
