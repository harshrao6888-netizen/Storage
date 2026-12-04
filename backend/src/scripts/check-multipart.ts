/**
 * Real-bucket multipart round trip with SYNTHETIC data (never personal media).
 *
 *   npm run check:multipart
 *
 * - Refuses to run unless S3_KEY_PREFIX is set (e.g. "dev/").
 * - Uploads a ~5 MiB synthetic object in 2 parts under {prefix}users/synthetic-smoke-user/…,
 *   verifies S3 enforces per-part SHA-256 and signed headers, completes, verifies, then deletes
 *   that object. Also checks AbortMultipartUpload (permission + behaviour).
 * Prints statuses only: no bucket name, URLs, signatures or credentials.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createS3Client } from '../config/aws.ts';
import { ConfigError, loadConfig } from '../config/env.ts';
import { S3ObjectStorage } from '../services/objectStorage.ts';
import { originalObjectKey } from '../utils/s3Keys.ts';

const results: { ok: boolean }[] = [];
function record(step: string, ok: boolean, detail: string) {
  results.push({ ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${step.padEnd(50)} ${detail}`);
}
const sha = (b: Buffer) => createHash('sha256').update(b).digest('base64');
const code = (xml: string) => /<Code>([A-Za-z]+)<\/Code>/.exec(xml)?.[1] ?? '';
const errName = (e: unknown) => {
  const x = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return `${x?.name ?? 'Error'}${x?.$metadata?.httpStatusCode ? ` (HTTP ${x.$metadata.httpStatusCode})` : ''}`;
};

async function put(url: string, headers: Record<string, string>, body: Buffer) {
  const res = await fetch(url, {
    method: 'PUT',
    headers,
    body: new Uint8Array(body),
    redirect: 'error',
  });
  return { status: res.status, code: res.ok ? '' : code(await res.text()) };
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
  const part1 = Buffer.alloc(5 * 1024 * 1024, 0x61); // S3 minimum part size
  part1.write('%PDF-1.7\n', 0); // a recognisable signature for the head check
  const part2 = Buffer.alloc(1024, 0x62);
  console.log(
    `Synthetic object: ${config.s3.keyPrefix}users/synthetic-smoke-user/originals/<uuid> (5 MiB + 1 KiB)\n`,
  );

  let uploadId: string | undefined;
  try {
    uploadId = await storage.createMultipart(key, 'application/pdf');
    record('CreateMultipartUpload (SSE-S3, SHA-256)', true, 'started');

    const p1 = await storage.presignPart({
      key,
      multipartUploadId: uploadId,
      partNumber: 1,
      checksumSha256: sha(part1),
      contentLength: part1.length,
      expiresInSeconds: 300,
    });
    const signed = new URL(p1.url).searchParams.get('X-Amz-SignedHeaders') ?? '';
    record(
      'Part URL signs checksum header',
      signed.includes('x-amz-checksum-sha256'),
      signed.includes('x-amz-checksum-sha256') ? 'signed' : 'NOT signed',
    );
    record(
      'Part URL signs content-length',
      signed.includes('content-length'),
      signed.includes('content-length') ? 'signed' : 'NOT signed',
    );

    let r = await put(p1.url, {}, part1);
    record('Rejects part without checksum header', r.status >= 400, `HTTP ${r.status} ${r.code}`);
    const tampered = Buffer.from(part1);
    tampered[100] = 0x00;
    r = await put(p1.url, p1.headers, tampered);
    record('Rejects part whose bytes do not match', r.status >= 400, `HTTP ${r.status} ${r.code}`);
    r = await put(p1.url, p1.headers, part1);
    record(
      'Accepts the exact part',
      r.status >= 200 && r.status < 300,
      `HTTP ${r.status} ${r.code}`,
    );

    const p2 = await storage.presignPart({
      key,
      multipartUploadId: uploadId,
      partNumber: 2,
      checksumSha256: sha(part2),
      contentLength: part2.length,
      expiresInSeconds: 300,
    });
    r = await put(p2.url, p2.headers, part2);
    record(
      'Accepts the last (small) part',
      r.status >= 200 && r.status < 300,
      `HTTP ${r.status} ${r.code}`,
    );

    const parts = await storage.listParts(key, uploadId);
    record(
      'ListParts returns both parts',
      parts?.length === 2,
      `${parts?.length ?? 'none'} part(s)`,
    );
    record(
      'ListParts reports sizes',
      parts?.[0]?.sizeBytes === part1.length && parts?.[1]?.sizeBytes === part2.length,
      parts ? parts.map((p) => p.sizeBytes).join(' + ') : '-',
    );
    record(
      'ListParts reports part checksums',
      parts?.[0]?.checksumSha256 === sha(part1) && parts?.[1]?.checksumSha256 === sha(part2),
      parts?.[0]?.checksumSha256 ? 'match' : 'missing',
    );

    await storage.completeMultipart(key, uploadId, parts ?? []);
    uploadId = undefined;
    record('CompleteMultipartUpload', true, 'completed');

    const info = await storage.head(key);
    record(
      'Object size is the sum of parts',
      info?.sizeBytes === part1.length + part2.length,
      `${info?.sizeBytes} bytes`,
    );
    record(
      'Object is SSE-S3 encrypted',
      info?.serverSideEncryption === 'AES256',
      String(info?.serverSideEncryption),
    );
    record(
      'Composite checksum present',
      /-2$/.test(info?.checksumSha256 ?? ''),
      info?.checksumSha256 ? 'present (…-2)' : 'missing',
    );
    const head = await storage.readHead(key, 8);
    record(
      'Signature bytes readable',
      head.toString('latin1').startsWith('%PDF-'),
      `${head.length} bytes`,
    );
  } catch (err) {
    record('Unexpected error', false, errName(err));
  } finally {
    if (uploadId) await storage.abortMultipart(key, uploadId).catch(() => undefined);
    try {
      await storage.delete(key);
      record('Synthetic object deleted', (await storage.head(key)) === null, 'cleaned up');
    } catch (err) {
      record('Synthetic object deleted', false, errName(err));
    }
  }

  // Abort behaviour + permission (s3:AbortMultipartUpload, s3:ListMultipartUploadParts).
  const key2 = originalObjectKey(config.s3.keyPrefix, 'synthetic-smoke-user', randomUUID());
  try {
    const id2 = await storage.createMultipart(key2, 'application/pdf');
    await storage.abortMultipart(key2, id2);
    record('AbortMultipartUpload permitted', true, 'aborted');
    const after = await storage.listParts(key2, id2);
    record(
      'Aborted upload is gone',
      after === null,
      after === null ? 'NoSuchUpload' : 'still listed',
    );
  } catch (err) {
    record('AbortMultipartUpload permitted', false, errName(err));
  }
  client.destroy();

  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${failed === 0 ? 'All checks passed.' : `${failed} check(s) failed.`}`);
  return failed === 0 ? 0 : 2;
}

main().then(
  (c) => process.exit(c),
  (err: unknown) => {
    console.error(`Unexpected failure: ${err instanceof Error ? err.name : 'UnknownError'}`);
    process.exit(1);
  },
);
