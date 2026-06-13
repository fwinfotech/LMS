import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * Feature 017 (research R6) — the brand-asset storage seam. Brand asset BYTES (the
 * logo + future imagery) live behind this port: the S3-compatible (AWS Mumbai) adapter
 * is the production binding, the {@link FilesystemBrandAssetStorageAdapter} is the
 * dev/test default. Mirrors the recording/file object-storage ports exactly
 * (encrypt-at-rest, traversal-safe org-namespaced key path, idempotent delete) but with
 * its own keyspace so the file-workflow retention/scan lifecycle stays out of branding.
 * On-disk bytes are NEVER plaintext (AES-256-GCM at rest). Assets are NEVER committed.
 */

export interface BrandAssetPutInput {
  /** Org-namespaced key: org/<organizationId>/branding/<assetId>. */
  readonly key: string;
  /** The PLAINTEXT asset bytes (the adapter encrypts at rest). */
  readonly bytes: Uint8Array;
}

export interface BrandAssetPutResult {
  readonly backend: string;
  readonly sizeBytes: number;
}

export interface BrandAssetGetInput {
  readonly key: string;
}

export interface BrandAssetDeleteInput {
  readonly key: string;
}

export interface BrandAssetStoragePort {
  /** Store the bytes (encrypted at rest); returns the backend + stored size. */
  put(input: BrandAssetPutInput): Promise<BrandAssetPutResult>;
  /** Fetch + decrypt the stored bytes; null when the key is absent/unreadable. */
  get(input: BrandAssetGetInput): Promise<Uint8Array | null>;
  /** Remove the stored bytes (idempotent — a missing key is a no-op). */
  delete(input: BrandAssetDeleteInput): Promise<void>;
}

export const BRAND_ASSET_STORAGE_PORT = Symbol('BRAND_ASSET_STORAGE_PORT');

const IV_BYTES = 12; // AES-GCM standard nonce length
const TAG_BYTES = 16; // GCM auth tag length

/**
 * Default filesystem-fallback adapter (dev/tests). Writes AES-256-GCM ciphertext under
 * BRAND_ASSET_STORAGE_DIR at the org-namespaced key path. File layout:
 * `[12-byte IV][16-byte auth tag][ciphertext]` so the bytes on disk are never plaintext.
 * `backend` is reported 'filesystem' ('s3' for the prod binding behind the SAME port).
 */
@Injectable()
export class FilesystemBrandAssetStorageAdapter implements BrandAssetStoragePort {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async put(input: BrandAssetPutInput): Promise<BrandAssetPutResult> {
    const path = this.pathFor(input.key);
    await mkdir(dirname(path), { recursive: true });
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(
      'aes-256-gcm',
      Buffer.from(this.env.brandAssetEncKey),
      iv,
    );
    const ciphertext = Buffer.concat([
      cipher.update(Buffer.from(input.bytes)),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    await writeFile(path, Buffer.concat([iv, tag, ciphertext]));
    return { backend: 'filesystem', sizeBytes: input.bytes.byteLength };
  }

  async get(input: BrandAssetGetInput): Promise<Uint8Array | null> {
    const path = this.pathFor(input.key);
    let raw: Buffer;
    try {
      raw = await readFile(path);
    } catch {
      return null; // absent — a clear null, never a throw (serve falls back to no-logo)
    }
    if (raw.length < IV_BYTES + TAG_BYTES) return null;
    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        Buffer.from(this.env.brandAssetEncKey),
        iv,
      );
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
      return new Uint8Array(plaintext);
    } catch {
      // GCM auth tag failed — tampered/corrupted. Return null so the serve treats it
      // as unreadable (404 → no-logo fallback) rather than throwing.
      return null;
    }
  }

  async delete(input: BrandAssetDeleteInput): Promise<void> {
    const path = this.pathFor(input.key);
    await rm(path, { force: true }); // idempotent: missing path is a no-op
  }

  /** Resolve a key to an on-disk path, guarding against traversal out of the root. */
  private pathFor(key: string): string {
    const root = normalize(this.env.brandAssetStorageDir);
    const safeKey = normalize(key).replace(/^(\.\.(\/|\\|$))+/, '');
    const path = join(root, safeKey);
    if (
      !normalize(path).startsWith(normalize(root) + sep) &&
      normalize(path) !== normalize(root)
    ) {
      return join(root, safeKey.replace(/[^a-zA-Z0-9/_-]/g, '_'));
    }
    return path;
  }
}

/** The org-namespaced storage key for a brand asset (R6). */
export function brandAssetKey(organizationId: string, assetId: string): string {
  return `org/${organizationId}/branding/${assetId}`;
}
