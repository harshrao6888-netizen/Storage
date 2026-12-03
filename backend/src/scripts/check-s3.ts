/**
 * Non-destructive S3 connectivity and posture check.
 *
 *   npm run check:s3
 *
 * Bucket-level read-only calls only. Never lists, reads, writes or deletes objects.
 * Prints no bucket name, account id, ARN, credential, or raw AWS error message.
 */
import { createS3Client } from '../config/aws.ts';
import { ConfigError, loadConfig } from '../config/env.ts';
import { runBucketChecks, type CheckStatus } from '../services/s3BucketCheck.ts';

const ICON: Record<CheckStatus, string> = {
  pass: 'PASS  ',
  warn: 'WARN  ',
  fail: 'FAIL  ',
  denied: 'DENIED',
  error: 'ERROR ',
};

async function main(): Promise<number> {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }

  console.log('S3 posture check (read-only; no objects listed or accessed)');
  console.log(
    `Credential source: ${config.aws.usesStaticCredentials ? 'environment access keys' : 'default provider chain (role/profile)'}`,
  );
  console.log('');

  const client = createS3Client(config);
  try {
    const results = await runBucketChecks(client, config.s3.bucketName);
    const width = Math.max(...results.map((r) => r.check.length));
    for (const r of results) {
      console.log(`[${ICON[r.status]}] ${r.check.padEnd(width)}  ${r.detail}`);
    }
    const accessOk = results[0]?.status === 'pass';
    console.log('');
    console.log(
      accessOk
        ? 'Result: bucket reachable.'
        : 'Result: bucket NOT reachable with current configuration.',
    );
    return accessOk ? 0 : 2;
  } finally {
    client.destroy();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`Unexpected failure: ${err instanceof Error ? err.name : 'UnknownError'}`);
    process.exit(1);
  },
);
