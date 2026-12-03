/**
 * Real-bucket upload round trip with a SYNTHETIC file (never personal media).
 *
 *   npm run check:upload
 *
 * - Refuses to run unless S3_KEY_PREFIX is set (e.g. "dev/"), so test objects stay isolated.
 * - Creates exactly one synthetic object under {prefix}users/synthetic-smoke-user/originals/{uuid},
 *   verifies it, and deletes that object (and only that object) at the end.
 * - Verifies that S3 itself enforces the presigned POST policy: wrong checksum, wrong size and
 *   tampered Content-Type must all be rejected.
 * Prints statuses only: no bucket name, URLs, signatures or credentials.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createS3Client } from '../config/aws.ts';
import { ConfigError, loadConfig } from '../config/env.ts';
import { S3ObjectStorage } from '../services/objectStorage.ts';
import { originalObjectKey } from '../utils/s3Keys.ts';

const results: { step: string; ok: boolean; detail: string }[] = [];
const record = (step: string, ok: boolean, detail: string) => {
  results.push({ step, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${step.padEnd(44)} ${detail}`);
};

function s3ErrorCode(xml: string): string {
  return /<Code>([A-Za-z]+)<\/Code>/.exec(xml)?.[1] ?? 'no error code';
}

async function postForm(url: string, fields: Record<string, string>, body: Buffer, type: string) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(body)], { type }));
  const res = await fetch(url, { method: 'POST', body: form, redirect: 'error' });
  return { status: res.status, code: res.ok ? '' : s3ErrorCode(await res.text()) };
}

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
  if (!config.s3.keyPrefix) {
    console.error('Refusing to run: set S3_KEY_PREFIX (e.g. "dev/") to isolate test objects.');
    return 1;
  }

  const client = createS3Client(config);
  const storage = new S3ObjectStorage(client, config.s3.bucketName);
  const key = originalObjectKey(config.s3.keyPrefix, 'synthetic-smoke-user', randomUUID());
  const content = Buffer.from('Personal Drive synthetic upload check\n'.repeat(27).slice(0, 1024));
  const sha = createHash('sha256').update(content).digest('base64');
  const contentType = 'text/plain';
  console.log(
    `Synthetic object: ${config.s3.keyPrefix}users/synthetic-smoke-user/originals/<uuid> (1024 bytes)\n`,
  );

  try {
    const post = await storage.presignPost({
      key,
      contentType,
      sizeBytes: content.length,
      checksumSha256: sha,
      expiresInSeconds: 120,
    });
    record('Presigned POST created', true, `fields: ${Object.keys(post.fields).length}`);

    // Negative checks first: each must be rejected by S3.
    const wrongBytes = Buffer.from(content);
    wrongBytes[0] = wrongBytes[0]! ^ 0xff; // same size, different content → checksum mismatch
    let r = await postForm(post.url, post.fields, wrongBytes, contentType);
    record('Rejects content not matching SHA-256', r.status >= 400, `HTTP ${r.status} ${r.code}`);

    r = await postForm(
      post.url,
      post.fields,
      Buffer.concat([content, Buffer.from('x')]),
      contentType,
    );
    record(
      'Rejects wrong size (content-length-range)',
      r.status >= 400,
      `HTTP ${r.status} ${r.code}`,
    );

    r = await postForm(
      post.url,
      { ...post.fields, 'Content-Type': 'text/html' },
      content,
      'text/html',
    );
    record('Rejects tampered Content-Type', r.status >= 400, `HTTP ${r.status} ${r.code}`);

    r = await postForm(post.url, { ...post.fields, key: `${key}-other` }, content, contentType);
    record('Rejects a different object key', r.status >= 400, `HTTP ${r.status} ${r.code}`);

    // Positive upload.
    r = await postForm(post.url, post.fields, content, contentType);
    record(
      'Accepts the exact declared file',
      r.status >= 200 && r.status < 300,
      `HTTP ${r.status} ${r.code}`,
    );

    const info = await storage.head(key);
    record('HeadObject finds the object', info !== null, info ? 'found' : 'missing');
    record('Stored size matches', info?.sizeBytes === content.length, `${info?.sizeBytes} bytes`);
    record(
      'Stored SHA-256 checksum matches',
      info?.checksumSha256 === sha,
      info?.checksumSha256 ? 'checksum present' : 'no checksum returned',
    );
    record(
      'Server-side encryption is SSE-S3',
      info?.serverSideEncryption === 'AES256',
      String(info?.serverSideEncryption),
    );

    const head = await storage.readHead(key, 16);
    record(
      'Ranged GET returns first bytes only',
      head.length === 16 && head.equals(content.subarray(0, 16)),
      `${head.length} bytes`,
    );

    // Preview/download read the current object (no versionId), which works with versioning on
    // without needing s3:GetObjectVersion.
    console.log(
      `       (versioning: ${info?.versionId ? 'ON (version ids returned)' : 'OFF'}; app reads current version)`,
    );

    const url = await storage.presignGet({
      key,
      contentType,
      contentDisposition: 'attachment; filename="synthetic.txt"',
      expiresInSeconds: 60,
    });
    const res = await fetch(url, { redirect: 'error' });
    const body = Buffer.from(await res.arrayBuffer());
    record(
      'Presigned GET downloads identical bytes',
      res.ok && body.equals(content),
      `HTTP ${res.status}`,
    );
    record(
      'Download forced as attachment',
      (res.headers.get('content-disposition') ?? '').startsWith('attachment'),
      res.headers.get('content-disposition') ? 'attachment' : 'missing',
    );
    record(
      'Download not cacheable',
      (res.headers.get('cache-control') ?? '').includes('no-store'),
      res.headers.get('cache-control') ?? 'missing',
    );
  } catch (err) {
    const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
    record(
      'Unexpected error',
      false,
      `${e?.name ?? 'Error'}${e?.$metadata?.httpStatusCode ? ` (HTTP ${e.$metadata.httpStatusCode})` : ''}`,
    );
  } finally {
    try {
      await storage.delete(key);
      const gone = (await storage.head(key)) === null;
      record('Synthetic object deleted', gone, gone ? 'cleaned up' : 'still present');
    } catch (err) {
      record('Synthetic object deleted', false, (err as Error)?.name ?? 'Error');
    }
    // Defensive: also remove the decoy key if a negative test unexpectedly succeeded.
    await storage.delete(`${key}-other`).catch(() => undefined);
    client.destroy();
  }

  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${failed === 0 ? 'All checks passed.' : `${failed} check(s) failed.`}`);
  return failed === 0 ? 0 : 2;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`Unexpected failure: ${err instanceof Error ? err.name : 'UnknownError'}`);
    process.exit(1);
  },
);
