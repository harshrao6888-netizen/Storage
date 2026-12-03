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
  S3Client,
} from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, describe, expect, it } from 'vitest';
import { runBucketChecks } from '../../src/services/s3BucketCheck.ts';

const s3 = mockClient(S3Client);
const client = new S3Client({ region: 'us-east-1' });
const BUCKET = 'synthetic-test-bucket';

function awsError(
  name: string,
  status: number,
  message = 'User: arn:aws:iam::000000000000:user/synthetic is not authorized',
) {
  return Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status } });
}

afterEach(() => s3.reset());

describe('runBucketChecks', () => {
  it('reports a hardened bucket as passing', async () => {
    s3.on(HeadBucketCommand).resolves({});
    s3.on(GetBucketEncryptionCommand).resolves({
      ServerSideEncryptionConfiguration: {
        Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }],
      },
    });
    s3.on(GetPublicAccessBlockCommand).resolves({
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        IgnorePublicAcls: true,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: true,
      },
    });
    s3.on(GetBucketOwnershipControlsCommand).resolves({
      OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
    });
    s3.on(GetBucketPolicyStatusCommand).resolves({ PolicyStatus: { IsPublic: false } });
    s3.on(GetBucketPolicyCommand).resolves({
      Policy:
        '{"Statement":[{"Effect":"Deny","Condition":{"Bool":{"aws:SecureTransport":"false"}}}]}',
    });
    s3.on(GetBucketVersioningCommand).resolves({ Status: 'Enabled' });
    s3.on(GetBucketCorsCommand).resolves({
      CORSRules: [{ AllowedOrigins: ['http://localhost:5173'], AllowedMethods: ['PUT'] }],
    });
    s3.on(GetBucketLifecycleConfigurationCommand).resolves({
      Rules: [{ Status: 'Enabled', AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 } }],
    });

    const results = await runBucketChecks(client, BUCKET);
    expect(results).toHaveLength(9);
    expect(results.every((r) => r.status === 'pass')).toBe(true);
  });

  it('treats AccessDenied as "denied" and never leaks the ARN from the AWS message', async () => {
    s3.onAnyCommand().rejects(awsError('AccessDenied', 403));
    const results = await runBucketChecks(client, BUCKET);
    expect(results.every((r) => r.status === 'denied')).toBe(true);
    const raw = JSON.stringify(results);
    expect(raw).not.toContain('arn:aws');
    expect(raw).not.toContain('000000000000');
    expect(raw).not.toContain(BUCKET);
  });

  it('flags insecure configurations', async () => {
    s3.on(HeadBucketCommand).resolves({});
    s3.on(GetBucketEncryptionCommand).rejects(
      awsError('ServerSideEncryptionConfigurationNotFoundError', 404),
    );
    s3.on(GetPublicAccessBlockCommand).resolves({
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: false,
        IgnorePublicAcls: true,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: true,
      },
    });
    s3.on(GetBucketOwnershipControlsCommand).resolves({
      OwnershipControls: { Rules: [{ ObjectOwnership: 'ObjectWriter' }] },
    });
    s3.on(GetBucketPolicyStatusCommand).resolves({ PolicyStatus: { IsPublic: true } });
    s3.on(GetBucketPolicyCommand).resolves({ Policy: '{}' });
    s3.on(GetBucketVersioningCommand).resolves({});
    s3.on(GetBucketCorsCommand).resolves({
      CORSRules: [{ AllowedOrigins: ['*'], AllowedMethods: ['GET'] }],
    });
    s3.on(GetBucketLifecycleConfigurationCommand).rejects(
      awsError('NoSuchLifecycleConfiguration', 404),
    );

    const byCheck = Object.fromEntries(
      (await runBucketChecks(client, BUCKET)).map((r) => [r.check, r.status]),
    );
    expect(byCheck['Block Public Access']).toBe('fail');
    expect(byCheck['ACLs disabled (Object Ownership)']).toBe('fail');
    expect(byCheck['Bucket policy not public']).toBe('fail');
    expect(byCheck['S3 CORS']).toBe('fail');
    expect(byCheck['Versioning']).toBe('warn');
    expect(byCheck['HTTPS-only bucket policy']).toBe('warn');
    expect(byCheck['Abort incomplete multipart uploads']).toBe('warn');
  });

  it('reports missing bucket and wrong region clearly', async () => {
    s3.onAnyCommand().rejects(awsError('NotFound', 404));
    expect((await runBucketChecks(client, BUCKET))[0]?.status).toBe('fail');
    s3.reset();
    s3.onAnyCommand().rejects(awsError('PermanentRedirect', 301));
    expect((await runBucketChecks(client, BUCKET))[0]?.detail).toContain('AWS_REGION');
  });

  it('only issues bucket-level read commands (never object list/get/put/delete)', async () => {
    s3.onAnyCommand().resolves({});
    await runBucketChecks(client, BUCKET);
    const allowed = new Set([
      'HeadBucketCommand',
      'GetBucketEncryptionCommand',
      'GetPublicAccessBlockCommand',
      'GetBucketOwnershipControlsCommand',
      'GetBucketPolicyStatusCommand',
      'GetBucketPolicyCommand',
      'GetBucketVersioningCommand',
      'GetBucketCorsCommand',
      'GetBucketLifecycleConfigurationCommand',
    ]);
    for (const call of s3.calls()) {
      expect(allowed.has(call.args[0].constructor.name)).toBe(true);
    }
  });
});
