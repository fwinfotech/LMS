import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

/**
 * Storage configuration (FR-018). Bucket, prefix, endpoint, region, credentials, TTLs, the per-file
 * size cap, and the content-type allow-list — all from env, NEVER from client input. Sane spec
 * defaults: 25 MB per file, 15 min upload-URL TTL, 5 min download-URL TTL, a common document/image/data
 * allow-list with executables excluded.
 */
export interface StorageConfig {
  bucket: string;
  prefix: string;
  endpoint: string | undefined;
  region: string;
  accessKeyId: string | undefined;
  secretAccessKey: string | undefined;
  /** Force path-style addressing (required by MinIO). */
  forcePathStyle: boolean;
  uploadTtlSec: number;
  downloadTtlSec: number;
  maxFileSize: number;
  allowedContentTypes: readonly string[];
}

export const DEFAULT_MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB
export const DEFAULT_UPLOAD_TTL_SEC = 15 * 60; // 15 minutes
export const DEFAULT_DOWNLOAD_TTL_SEC = 5 * 60; // 5 minutes
export const DEFAULT_BUCKET = 'novaflow-attachments';
export const DEFAULT_PREFIX = 'attachments';
export const DEFAULT_REGION = 'us-east-1';

/**
 * Common document / image / data types. Executables and scripts are deliberately excluded (the v1
 * abuse control alongside the size cap; the pending→ready finalize gate is the future scan point).
 */
export const DEFAULT_ALLOWED_CONTENT_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/zip',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
];

type Env = Record<string, string | undefined>;

/** Parse a positive integer env var; fail closed (throws) on a malformed value. */
function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new ValidationFailedError(`Invalid ${name}: must be a positive integer`, { value: raw });
  }
  return n;
}

/** Parse a comma-separated allow-list; empty/unset falls back to the default. */
function parseAllowList(raw: string | undefined): readonly string[] {
  if (raw === undefined || raw.trim() === '') return DEFAULT_ALLOWED_CONTENT_TYPES;
  const list = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
  if (list.length === 0) return DEFAULT_ALLOWED_CONTENT_TYPES;
  return list;
}

/** Load the storage config from env with spec defaults. Never reads client input. */
export function loadStorageConfig(env: Env = process.env): StorageConfig {
  return {
    bucket: env['STORAGE_BUCKET'] ?? DEFAULT_BUCKET,
    prefix: env['STORAGE_PREFIX'] ?? DEFAULT_PREFIX,
    endpoint: env['STORAGE_ENDPOINT'] || undefined,
    region: env['STORAGE_REGION'] ?? DEFAULT_REGION,
    accessKeyId: env['STORAGE_ACCESS_KEY_ID'] || undefined,
    secretAccessKey: env['STORAGE_SECRET_ACCESS_KEY'] || undefined,
    forcePathStyle: env['STORAGE_FORCE_PATH_STYLE'] === '1' || env['STORAGE_FORCE_PATH_STYLE'] === 'true',
    uploadTtlSec: parsePositiveInt(env['STORAGE_UPLOAD_TTL_SEC'], DEFAULT_UPLOAD_TTL_SEC, 'STORAGE_UPLOAD_TTL_SEC'),
    downloadTtlSec: parsePositiveInt(
      env['STORAGE_DOWNLOAD_TTL_SEC'],
      DEFAULT_DOWNLOAD_TTL_SEC,
      'STORAGE_DOWNLOAD_TTL_SEC',
    ),
    maxFileSize: parsePositiveInt(env['STORAGE_MAX_FILE_SIZE'], DEFAULT_MAX_FILE_SIZE, 'STORAGE_MAX_FILE_SIZE'),
    allowedContentTypes: parseAllowList(env['STORAGE_ALLOWED_CONTENT_TYPES']),
  };
}

/** True when the content type is on the configured allow-list (case-insensitive). */
export function isAllowedContentType(config: StorageConfig, contentType: string): boolean {
  return config.allowedContentTypes.includes(contentType.toLowerCase());
}
