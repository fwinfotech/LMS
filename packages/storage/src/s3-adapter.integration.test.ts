import { describe, expect, it } from 'vitest';

import { loadStorageConfig } from './config';
import { buildKey } from './keys';
import { S3StorageAdapter } from './s3-adapter';

/**
 * DB-free S3 adapter round-trip against a real MinIO when TEST_S3_ENDPOINT is set, else skips cleanly.
 * Proves presign-PUT → GET → head → delete works against an S3-compatible store (FR-001).
 */
const hasS3 = !!process.env.TEST_S3_ENDPOINT;

describe.skipIf(!hasS3)('S3StorageAdapter round-trip (MinIO)', () => {
  const config = loadStorageConfig({
    STORAGE_ENDPOINT: process.env.TEST_S3_ENDPOINT,
    STORAGE_BUCKET: process.env.TEST_S3_BUCKET ?? 'novaflow-test',
    STORAGE_ACCESS_KEY_ID: process.env.TEST_S3_ACCESS_KEY ?? 'minioadmin',
    STORAGE_SECRET_ACCESS_KEY: process.env.TEST_S3_SECRET_KEY ?? 'minioadmin',
    STORAGE_FORCE_PATH_STYLE: '1',
    STORAGE_REGION: 'us-east-1',
  });

  it('presign-PUT → GET → head → delete', async () => {
    const adapter = new S3StorageAdapter(config);
    const key = buildKey(config.prefix, 'ws-it', `att-${Date.now()}`);
    const bytes = Buffer.from('hello minio');

    const up = await adapter.presignUpload({ key, contentType: 'text/plain', maxSize: 1000, ttlSec: 300 });
    const put = await fetch(up.url, { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: bytes });
    expect(put.ok).toBe(true);

    const head = await adapter.headObject(key);
    expect(head).not.toBeNull();
    expect(head?.size).toBe(bytes.byteLength);

    const down = await adapter.presignDownload({ key, ttlSec: 300, filename: 'h.txt', contentType: 'text/plain' });
    const get = await fetch(down.url);
    expect(await get.text()).toBe('hello minio');

    await adapter.deleteObject(key);
    expect(await adapter.headObject(key)).toBeNull();
    // Delete is idempotent.
    await expect(adapter.deleteObject(key)).resolves.toBeUndefined();
  });
});
