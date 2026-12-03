import {
  GetBucketCorsCommand,
  GetBucketEncryptionCommand,
  GetBucketLifecycleConfigurationCommand,
  GetBucketOwnershipControlsCommand,
  GetBucketPolicyCommand,
  GetBucketPolicyStatusCommand,
  GetBucketVersioningCommand,
  GetPublicAccessBlockCommand,
  HeadBucketCommand,
  type S3Client,
} from '@aws-sdk/client-s3';

/**
 * Read-only S3 bucket posture check.
 *
 * Uses only bucket-level GET/HEAD calls. It never lists, reads, writes or deletes objects, so
 * no personal file names or content are touched. Output never includes the bucket name, AWS
 * account id, IAM ARNs, or raw AWS error messages (AccessDenied messages embed the caller ARN).
 */

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'denied' | 'error';

export interface CheckResult {
  check: string;
  status: CheckStatus;
  detail: string;
}

interface AwsLikeError {
  name?: string;
  $metadata?: { httpStatusCode?: number };
}

function describeError(err: unknown): { name: string; status: number | undefined } {
  const e = (err ?? {}) as AwsLikeError;
  return { name: e.name ?? 'UnknownError', status: e.$metadata?.httpStatusCode };
}

function deniedOrError(check: string, err: unknown): CheckResult {
  const { name, status } = describeError(err);
  if (status === 403 || name === 'AccessDenied' || name === 'Forbidden') {
    return {
      check,
      status: 'denied',
      detail:
        'Not permitted for this IAM identity (expected under least privilege). Verify in the AWS console.',
    };
  }
  return { check, status: 'error', detail: `${name}${status ? ` (HTTP ${status})` : ''}` };
}

export async function runBucketChecks(client: S3Client, bucket: string): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const Bucket = bucket;

  // 1. Reachability + credentials (s3:ListBucket on the bucket ARN).
  try {
    await client.send(new HeadBucketCommand({ Bucket }));
    results.push({
      check: 'Bucket access (HeadBucket)',
      status: 'pass',
      detail: 'Bucket reachable with current credentials.',
    });
  } catch (err) {
    const { name, status } = describeError(err);
    if (status === 404) {
      results.push({
        check: 'Bucket access (HeadBucket)',
        status: 'fail',
        detail: 'Bucket not found. Check S3_BUCKET_NAME.',
      });
    } else if (status === 301) {
      results.push({
        check: 'Bucket access (HeadBucket)',
        status: 'fail',
        detail: 'Bucket is in a different region. Check AWS_REGION.',
      });
    } else if (name === 'CredentialsProviderError') {
      results.push({
        check: 'Bucket access (HeadBucket)',
        status: 'fail',
        detail: 'No AWS credentials found by the default provider chain.',
      });
    } else if (name === 'InvalidAccessKeyId' || name === 'SignatureDoesNotMatch') {
      results.push({
        check: 'Bucket access (HeadBucket)',
        status: 'fail',
        detail: `Credentials rejected (${name}).`,
      });
    } else {
      results.push(deniedOrError('Bucket access (HeadBucket)', err));
    }
  }

  // 2. Default encryption.
  try {
    const out = await client.send(new GetBucketEncryptionCommand({ Bucket }));
    const algo =
      out.ServerSideEncryptionConfiguration?.Rules?.[0]?.ApplyServerSideEncryptionByDefault
        ?.SSEAlgorithm;
    if (algo === 'AES256') {
      results.push({ check: 'Default encryption', status: 'pass', detail: 'SSE-S3 (AES256).' });
    } else if (algo) {
      results.push({
        check: 'Default encryption',
        status: 'warn',
        detail: `${algo} in use (project baseline is SSE-S3; KMS needs extra IAM permissions).`,
      });
    } else {
      results.push({
        check: 'Default encryption',
        status: 'fail',
        detail: 'No default encryption rule found.',
      });
    }
  } catch (err) {
    results.push(deniedOrError('Default encryption', err));
  }

  // 3. Block Public Access (bucket level).
  try {
    const out = await client.send(new GetPublicAccessBlockCommand({ Bucket }));
    const c = out.PublicAccessBlockConfiguration ?? {};
    const all =
      c.BlockPublicAcls && c.IgnorePublicAcls && c.BlockPublicPolicy && c.RestrictPublicBuckets;
    results.push({
      check: 'Block Public Access',
      status: all ? 'pass' : 'fail',
      detail: all
        ? 'All four settings enabled.'
        : 'One or more Block Public Access settings are disabled.',
    });
  } catch (err) {
    if (describeError(err).name === 'NoSuchPublicAccessBlockConfiguration') {
      results.push({
        check: 'Block Public Access',
        status: 'warn',
        detail: 'No bucket-level configuration (account-level setting may still apply).',
      });
    } else {
      results.push(deniedOrError('Block Public Access', err));
    }
  }

  // 4. Object ownership (ACLs disabled).
  try {
    const out = await client.send(new GetBucketOwnershipControlsCommand({ Bucket }));
    const ownership = out.OwnershipControls?.Rules?.[0]?.ObjectOwnership;
    results.push({
      check: 'ACLs disabled (Object Ownership)',
      status: ownership === 'BucketOwnerEnforced' ? 'pass' : 'fail',
      detail:
        ownership === 'BucketOwnerEnforced'
          ? 'BucketOwnerEnforced.'
          : `Object ownership is ${ownership ?? 'unset'}; ACLs may be active.`,
    });
  } catch (err) {
    if (describeError(err).name === 'OwnershipControlsNotFoundError') {
      results.push({
        check: 'ACLs disabled (Object Ownership)',
        status: 'fail',
        detail: 'No ownership controls; ACLs may be active.',
      });
    } else {
      results.push(deniedOrError('ACLs disabled (Object Ownership)', err));
    }
  }

  // 5. Policy status (is the bucket public via policy?).
  try {
    const out = await client.send(new GetBucketPolicyStatusCommand({ Bucket }));
    const isPublic = out.PolicyStatus?.IsPublic === true;
    results.push({
      check: 'Bucket policy not public',
      status: isPublic ? 'fail' : 'pass',
      detail: isPublic ? 'Bucket policy makes the bucket PUBLIC.' : 'Bucket policy is not public.',
    });
  } catch (err) {
    if (describeError(err).name === 'NoSuchBucketPolicy') {
      results.push({
        check: 'Bucket policy not public',
        status: 'pass',
        detail: 'No bucket policy (not public).',
      });
    } else {
      results.push(deniedOrError('Bucket policy not public', err));
    }
  }

  // 6. HTTPS-only policy (aws:SecureTransport deny). Policy text is inspected, never printed.
  try {
    const out = await client.send(new GetBucketPolicyCommand({ Bucket }));
    const hasTls = /aws:SecureTransport/.test(out.Policy ?? '');
    results.push({
      check: 'HTTPS-only bucket policy',
      status: hasTls ? 'pass' : 'warn',
      detail: hasTls
        ? 'Policy references aws:SecureTransport.'
        : 'No aws:SecureTransport condition found. See docs/AWS_SETUP.md.',
    });
  } catch (err) {
    if (describeError(err).name === 'NoSuchBucketPolicy') {
      results.push({
        check: 'HTTPS-only bucket policy',
        status: 'warn',
        detail: 'No bucket policy enforcing HTTPS. See docs/AWS_SETUP.md.',
      });
    } else {
      results.push(deniedOrError('HTTPS-only bucket policy', err));
    }
  }

  // 7. Versioning.
  try {
    const out = await client.send(new GetBucketVersioningCommand({ Bucket }));
    const s = out.Status;
    results.push({
      check: 'Versioning',
      status: s === 'Enabled' ? 'pass' : 'warn',
      detail:
        s === 'Enabled'
          ? 'Enabled.'
          : s === 'Suspended'
            ? 'Suspended.'
            : 'Never enabled (recommended for irreplaceable media).',
    });
  } catch (err) {
    results.push(deniedOrError('Versioning', err));
  }

  // 8. CORS (needed for direct browser uploads in Phase 3).
  try {
    const out = await client.send(new GetBucketCorsCommand({ Bucket }));
    const wildcard = (out.CORSRules ?? []).some((r) => (r.AllowedOrigins ?? []).includes('*'));
    results.push({
      check: 'S3 CORS',
      status: wildcard ? 'fail' : 'pass',
      detail: wildcard
        ? 'A CORS rule allows any origin ("*").'
        : `${out.CORSRules?.length ?? 0} rule(s), no wildcard origin.`,
    });
  } catch (err) {
    if (describeError(err).name === 'NoSuchCORSConfiguration') {
      results.push({
        check: 'S3 CORS',
        status: 'warn',
        detail: 'Not configured yet (required before Phase 3 browser uploads).',
      });
    } else {
      results.push(deniedOrError('S3 CORS', err));
    }
  }

  // 9. Lifecycle: abort incomplete multipart uploads.
  try {
    const out = await client.send(new GetBucketLifecycleConfigurationCommand({ Bucket }));
    const hasAbort = (out.Rules ?? []).some(
      (r) => r.Status === 'Enabled' && r.AbortIncompleteMultipartUpload?.DaysAfterInitiation,
    );
    results.push({
      check: 'Abort incomplete multipart uploads',
      status: hasAbort ? 'pass' : 'warn',
      detail: hasAbort
        ? 'Lifecycle rule present.'
        : 'No abort-incomplete-multipart rule. See docs/AWS_SETUP.md.',
    });
  } catch (err) {
    if (describeError(err).name === 'NoSuchLifecycleConfiguration') {
      results.push({
        check: 'Abort incomplete multipart uploads',
        status: 'warn',
        detail: 'No lifecycle configuration. See docs/AWS_SETUP.md.',
      });
    } else {
      results.push(deniedOrError('Abort incomplete multipart uploads', err));
    }
  }

  return results;
}
