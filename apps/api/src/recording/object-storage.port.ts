import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * T013 — the object-storage seam (C2/IP-2; the media-bytes store). The recorded
 * media bytes live behind this port: the S3-compatible (AWS Mumbai) adapter is the
 * production binding, the {@link FilesystemObjectStorageAdapter} is the dev/test
 * default. The on-disk bytes are NEVER plaintext (encrypt-at-rest, FR-009/SC-003):
 * the filesystem adapter writes AES-256-GCM ciphertext (the MFA_ENC_KEY crypto
 * shape — a random IV + the auth tag persisted alongside the ciphertext). `delete`
 * is idempotent (a missing file is a no-op — the retention exactly-once rule).
 */

export interface ObjectStoragePutInput {
  /** Org-namespaced key: org/<organizationId>/recording/<recordingId>/seg<seq>. */
  readonly key: string;
  /** The PLAINTEXT media bytes (the adapter encrypts at rest). */
  readonly bytes: Uint8Array;
}

export interface ObjectStoragePutResult {
  readonly backend: string;
  readonly sizeBytes: number;
}

export interface ObjectStorageGetInput {
  readonly key: string;
}

export interface ObjectStorageDeleteInput {
  readonly key: string;
}

export interface ObjectStoragePort {
  /** Store the bytes (encrypted at rest); returns the backend + stored size. */
  put(input: ObjectStoragePutInput): Promise<ObjectStoragePutResult>;
  /** Fetch + decrypt the stored bytes; null when the key is absent (deleted). */
  get(input: ObjectStorageGetInput): Promise<Uint8Array | null>;
  /** Remove the stored bytes (idempotent — a missing key is a no-op). */
  delete(input: ObjectStorageDeleteInput): Promise<void>;
}

export const OBJECT_STORAGE_PORT = Symbol('OBJECT_STORAGE_PORT');

const IV_BYTES = 12; // AES-GCM standard nonce length
const TAG_BYTES = 16; // GCM auth tag length

/**
 * Default filesystem-fallback adapter (dev/tests). Writes AES-256-GCM ciphertext
 * under RECORDING_STORAGE_DIR at the org-namespaced key path. The file layout is
 * `[12-byte IV][16-byte auth tag][ciphertext]` so the bytes on disk are never the
 * plaintext media (encrypt-at-rest). `backend` is reported as 'filesystem' ('s3'
 * for the prod binding behind the SAME port — not built tonight).
 */
@Injectable()
export class FilesystemObjectStorageAdapter implements ObjectStoragePort {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async put(input: ObjectStoragePutInput): Promise<ObjectStoragePutResult> {
    const path = this.pathFor(input.key);
    await mkdir(dirname(path), { recursive: true });
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(
      'aes-256-gcm',
      Buffer.from(this.env.recordingEncKey),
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

  async get(input: ObjectStorageGetInput): Promise<Uint8Array | null> {
    const path = this.pathFor(input.key);
    let raw: Buffer;
    try {
      raw = await readFile(path);
    } catch {
      return null; // absent (deleted by retention) — a clear null, never a throw
    }
    if (raw.length < IV_BYTES + TAG_BYTES) return null;
    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        Buffer.from(this.env.recordingEncKey),
        iv,
      );
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
      return new Uint8Array(plaintext);
    } catch {
      // The GCM auth tag failed — the ciphertext was tampered/corrupted. Return
      // null so the caller (integrity verify / serve) treats it as unreadable
      // rather than throwing; the integrity routine flags it as a mismatch.
      return null;
    }
  }

  async delete(input: ObjectStorageDeleteInput): Promise<void> {
    const path = this.pathFor(input.key);
    // idempotent: rm with force never throws on a missing path (exactly-once rule).
    await rm(path, { force: true });
  }

  /** Resolve a key to an on-disk path, guarding against traversal out of the root. */
  private pathFor(key: string): string {
    const root = normalize(this.env.recordingStorageDir);
    // Strip any path-traversal segments; the key is org-namespaced + opaque.
    const safeKey = normalize(key).replace(/^(\.\.(\/|\\|$))+/, '');
    const path = join(root, safeKey);
    if (!normalize(path).startsWith(normalize(root) + sep) && normalize(path) !== normalize(root)) {
      // Defense in depth: never write/read outside the configured root.
      return join(root, safeKey.replace(/[^a-zA-Z0-9/_-]/g, '_'));
    }
    return path;
  }
}
