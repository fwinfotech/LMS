import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import type { StorageConfig } from './config';
import {
  type HeadObjectResult,
  type PresignDownloadInput,
  type PresignUploadInput,
  type SignedUrl,
  type StoragePort,
  StorageUnavailableError,
} from './storage-port';

/**
 * The S3-compatible adapter (AWS S3 / MinIO) — the ONLY place in the monorepo that imports the AWS SDK
 * (Art. VII/X). It mints single-object presigned PUT/GET URLs and stats/deletes single objects through
 * the {@link StoragePort} interface; Fastify handlers and domain code depend on the port, never on this.
 *
 * - presignUpload: PUT scoped to one key, with the content type baked in so the URL cannot upload a
 *   different type. (Single-PUT within the size cap; the actual size is re-checked at finalize via
 *   headObject — Art. IX/SC-007.)
 * - presignDownload: GET scoped to one key with response-content-disposition (original filename) +
 *   response-content-type (stored type).
 * - headObject: HeadObjectCommand → { size, contentType, checksum (ETag) }; null when absent.
 * - deleteObject: idempotent (S3 delete of a missing key is success).
 */
export class S3StorageAdapter implements StoragePort {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(private readonly config: StorageConfig, client?: S3Client) {
    this.bucket = config.bucket;
    this.client =
      client ??
      new S3Client({
        region: config.region,
        forcePathStyle: config.forcePathStyle,
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
        ...(config.accessKeyId && config.secretAccessKey
          ? { credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } }
          : {}),
      });
  }

  async presignUpload(input: PresignUploadInput): Promise<SignedUrl> {
    try {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        ContentType: input.contentType,
      });
      const url = await getSignedUrl(this.client, command, { expiresIn: input.ttlSec });
      return { url, expiresAt: Date.now() + input.ttlSec * 1000 };
    } catch (err) {
      throw new StorageUnavailableError('Failed to presign upload', err);
    }
  }

  async presignDownload(input: PresignDownloadInput): Promise<SignedUrl> {
    try {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        ResponseContentType: input.contentType,
        ResponseContentDisposition: `attachment; filename="${sanitizeFilename(input.filename)}"`,
      });
      const url = await getSignedUrl(this.client, command, { expiresIn: input.ttlSec });
      return { url, expiresAt: Date.now() + input.ttlSec * 1000 };
    } catch (err) {
      throw new StorageUnavailableError('Failed to presign download', err);
    }
  }

  async headObject(key: string): Promise<HeadObjectResult | null> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return {
        size: res.ContentLength ?? 0,
        contentType: res.ContentType ?? 'application/octet-stream',
        checksum: (res.ETag ?? '').replace(/"/g, ''),
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw new StorageUnavailableError('Failed to head object', err);
    }
  }

  async deleteObject(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (err) {
      // S3 delete of a missing key is success; only a real outage is an error (FR-013).
      if (isNotFound(err)) return;
      throw new StorageUnavailableError('Failed to delete object', err);
    }
  }
}

/** Treat a 404/NotFound from the SDK as "object absent". */
function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number }; Code?: string };
  return (
    e?.name === 'NotFound' ||
    e?.name === 'NoSuchKey' ||
    e?.Code === 'NoSuchKey' ||
    e?.$metadata?.httpStatusCode === 404
  );
}

/** Strip characters that would break a content-disposition header. */
function sanitizeFilename(name: string): string {
  return name.replace(/[\r\n"\\]/g, '_');
}
