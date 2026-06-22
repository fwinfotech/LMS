/**
 * Object-storage abstraction (StoragePort) — the seam the API depends on for file bytes (FR-001).
 *
 * Every operation is scoped to exactly ONE object key (FR-002, FR-010, FR-013, INV-SIGNED-URL-SCOPED):
 * an upload URL writes only its declared key and cannot be repurposed to a second/different key, a
 * download URL reads only its key, and head/delete address a single key. The port issues short-lived
 * signed URLs; file bytes flow client↔store directly and never traverse the API process.
 *
 * The S3 SDK (the only third-party runtime dependency) is confined to the concrete adapter
 * ({@link ./s3-adapter}); domain/application code depends only on this interface (Art. X).
 */

/** Request to mint a single-object presigned upload (PUT) URL. */
export interface PresignUploadInput {
  /** The single object key the URL is scoped to (workspace-prefixed; built via {@link ./keys}). */
  key: string;
  /** Content type the upload must declare (enforced by the store on PUT). */
  contentType: string;
  /** Maximum byte size the store will accept for this PUT (content-length-range). */
  maxSize: number;
  /** Time-to-live of the URL in seconds; the URL fails at the store past this window. */
  ttlSec: number;
}

/** Request to mint a single-object presigned download (GET) URL. */
export interface PresignDownloadInput {
  /** The single object key the URL is scoped to. */
  key: string;
  /** Time-to-live of the URL in seconds. */
  ttlSec: number;
  /** Original filename advertised via response content-disposition. */
  filename: string;
  /** Stored content type advertised via response content-type. */
  contentType: string;
}

/** A minted, single-object signed URL with its absolute expiry (epoch ms). */
export interface SignedUrl {
  url: string;
  /** Absolute expiry as epoch milliseconds. */
  expiresAt: number;
}

/** Result of a head/stat of a stored object. */
export interface HeadObjectResult {
  size: number;
  contentType: string;
  /** Opaque content checksum (adapter-defined; e.g. ETag/MD5 for S3). */
  checksum: string;
}

/**
 * The storage port. All operations are single-object-key scoped (Art. II workspace isolation is
 * enforced by the key scheme — see {@link ./keys}).
 */
export interface StoragePort {
  /** Mint a single-object presigned upload URL (FR-006). */
  presignUpload(input: PresignUploadInput): Promise<SignedUrl>;
  /** Mint a single-object presigned download URL for a ready object (FR-010). */
  presignDownload(input: PresignDownloadInput): Promise<SignedUrl>;
  /** Stat the stored object; `null` when it does not exist (FR-008 finalize re-check). */
  headObject(key: string): Promise<HeadObjectResult | null>;
  /** Delete the stored object; idempotent — a missing object is success (FR-013). */
  deleteObject(key: string): Promise<void>;
}

/**
 * A foreseeable storage-backend outage (FR-015, edge case "Storage backend unavailable"): the API
 * surfaces this as a machine-readable error and a 503, never a 500, and never leaves a `ready` node
 * with no bytes. Thrown by adapters when the store is unreachable / errors transiently.
 */
export class StorageUnavailableError extends Error {
  readonly code = 'STORAGE_UNAVAILABLE';
  constructor(message = 'Storage backend is unavailable', cause?: unknown) {
    super(message);
    this.name = 'StorageUnavailableError';
    if (cause !== undefined) this.cause = cause;
  }
}

export function isStorageUnavailableError(err: unknown): err is StorageUnavailableError {
  return err instanceof StorageUnavailableError;
}
