/**
 * StoragePort TS contract (058) — the object-storage abstraction the API depends on (FR-001). Mirrors
 * packages/storage/src/storage-port.ts. All operations are single-object-key scoped.
 */

export interface PresignUploadInput {
  key: string;
  contentType: string;
  maxSize: number;
  ttlSec: number;
}

export interface PresignDownloadInput {
  key: string;
  ttlSec: number;
  filename: string;
  contentType: string;
}

export interface SignedUrl {
  url: string;
  expiresAt: number; // epoch ms
}

export interface HeadObjectResult {
  size: number;
  contentType: string;
  checksum: string;
}

export interface StoragePort {
  presignUpload(input: PresignUploadInput): Promise<SignedUrl>;
  presignDownload(input: PresignDownloadInput): Promise<SignedUrl>;
  headObject(key: string): Promise<HeadObjectResult | null>;
  /** Idempotent — a missing object is success. */
  deleteObject(key: string): Promise<void>;
}
