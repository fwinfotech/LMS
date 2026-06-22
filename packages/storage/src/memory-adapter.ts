import { checksum } from './keys';
import type {
  HeadObjectResult,
  PresignDownloadInput,
  PresignUploadInput,
  SignedUrl,
  StoragePort,
} from './storage-port';

interface StoredObject {
  bytes: Uint8Array;
  contentType: string;
  checksum: string;
}

interface PendingUpload {
  key: string;
  contentType: string;
  maxSize: number;
  expiresAt: number;
}

interface PendingDownload {
  key: string;
  expiresAt: number;
}

let counter = 0;
const nextToken = (): string => `t${(counter += 1)}-${Math.random().toString(36).slice(2)}`;

/**
 * In-memory fake StoragePort for unit/invariant suites (no external store). It mints opaque,
 * single-key URLs with an expiry, enforces the declared `maxSize`/`contentType` on a simulated PUT,
 * and `headObject`/`deleteObject` behave like S3 (delete is idempotent). The minted URL embeds an
 * opaque token bound to EXACTLY ONE key — `putBytes` refuses any other key or a second use, proving
 * INV-SIGNED-URL-SCOPED without a network.
 */
export class MemoryStorageAdapter implements StoragePort {
  private readonly objects = new Map<string, StoredObject>();
  private readonly uploads = new Map<string, PendingUpload>();
  private readonly downloads = new Map<string, PendingDownload>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  presignUpload(input: PresignUploadInput): Promise<SignedUrl> {
    const token = nextToken();
    const expiresAt = this.now() + input.ttlSec * 1000;
    this.uploads.set(token, {
      key: input.key,
      contentType: input.contentType,
      maxSize: input.maxSize,
      expiresAt,
    });
    return Promise.resolve({ url: `mem://upload/${token}`, expiresAt });
  }

  presignDownload(input: PresignDownloadInput): Promise<SignedUrl> {
    const token = nextToken();
    const expiresAt = this.now() + input.ttlSec * 1000;
    this.downloads.set(token, { key: input.key, expiresAt });
    return Promise.resolve({ url: `mem://download/${token}`, expiresAt });
  }

  headObject(key: string): Promise<HeadObjectResult | null> {
    const obj = this.objects.get(key);
    if (!obj) return Promise.resolve(null);
    return Promise.resolve({ size: obj.bytes.byteLength, contentType: obj.contentType, checksum: obj.checksum });
  }

  deleteObject(key: string): Promise<void> {
    // Idempotent — a missing object is success (FR-013).
    this.objects.delete(key);
    return Promise.resolve();
  }

  // --- test-only simulated client-side transfer (the bytes path the API never touches) ---

  /**
   * Simulate a client PUT against a presigned upload URL. Enforces single-key scoping (the token
   * writes ONLY its declared key — any other `key` is rejected), one-time use, TTL expiry, the size
   * cap, and the declared content type. Returns the stored size on success.
   */
  putBytes(url: string, key: string, bytes: Uint8Array, contentType?: string): number {
    const token = url.replace('mem://upload/', '');
    const pending = this.uploads.get(token);
    if (!pending) throw new Error('SignedUrlInvalidOrUsed');
    if (this.now() > pending.expiresAt) throw new Error('SignedUrlExpired');
    // INV-SIGNED-URL-SCOPED: the URL writes ONLY its one key; it cannot be repurposed to a different key.
    if (key !== pending.key) throw new Error('SignedUrlKeyMismatch');
    if (bytes.byteLength > pending.maxSize) throw new Error('ObjectTooLarge');
    const effectiveType = contentType ?? pending.contentType;
    if (effectiveType !== pending.contentType) throw new Error('ContentTypeMismatch');
    // Single use: consume the token so the same upload URL cannot write a second object.
    this.uploads.delete(token);
    this.objects.set(key, { bytes, contentType: effectiveType, checksum: checksum(bytes) });
    return bytes.byteLength;
  }

  /** Simulate a client GET against a presigned download URL (TTL + single-key scoped). */
  getBytes(url: string): { key: string; object: StoredObject } {
    const token = url.replace('mem://download/', '');
    const pending = this.downloads.get(token);
    if (!pending) throw new Error('SignedUrlInvalid');
    if (this.now() > pending.expiresAt) throw new Error('SignedUrlExpired');
    const object = this.objects.get(pending.key);
    if (!object) throw new Error('ObjectNotFound');
    return { key: pending.key, object };
  }

  /** Test helper: directly place bytes under a key (e.g. to simulate an out-of-band upload). */
  putObjectDirect(key: string, bytes: Uint8Array, contentType: string): void {
    this.objects.set(key, { bytes, contentType, checksum: checksum(bytes) });
  }

  /** Test helper: whether a key currently has stored bytes. */
  has(key: string): boolean {
    return this.objects.has(key);
  }
}
