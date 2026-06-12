import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * T012 — the file-blob object-storage seam (C2; mirrors recording/object-storage.port.ts).
 * The file BYTES live behind this port: the S3-compatible (AWS Mumbai) adapter is the
 * production binding, the {@link FilesystemObjectStorageAdapter} is the dev/test default.
 * The on-disk bytes are NEVER plaintext (encrypt-at-rest, FR-003/SC-014): the filesystem
 * adapter writes AES-256-GCM ciphertext (the RECORDING_ENC_KEY crypto shape — a random IV
 * + the auth tag persisted alongside the ciphertext) under the org-namespaced key path.
 * `delete` is idempotent (a missing file is a no-op — the retention exactly-once rule).
 */

export interface FileObjectStoragePutInput {
  /** Org-namespaced key: org/<organizationId>/file/<fileId>/v<versionSequence>. */
  readonly key: string;
  /** The PLAINTEXT file bytes (the adapter encrypts at rest). */
  readonly bytes: Uint8Array;
}

export interface FileObjectStoragePutResult {
  readonly backend: string;
  readonly sizeBytes: number;
}

export interface FileObjectStorageGetInput {
  readonly key: string;
}

export interface FileObjectStorageDeleteInput {
  readonly key: string;
}

export interface FileObjectStoragePort {
  /** Store the bytes (encrypted at rest); returns the backend + stored size. */
  put(input: FileObjectStoragePutInput): Promise<FileObjectStoragePutResult>;
  /** Fetch + decrypt the stored bytes; null when the key is absent (deleted). */
  get(input: FileObjectStorageGetInput): Promise<Uint8Array | null>;
  /** Remove the stored bytes (idempotent — a missing key is a no-op). */
  delete(input: FileObjectStorageDeleteInput): Promise<void>;
}

export const FILE_OBJECT_STORAGE_PORT = Symbol('FILE_OBJECT_STORAGE_PORT');

const IV_BYTES = 12; // AES-GCM standard nonce length
const TAG_BYTES = 16; // GCM auth tag length

/**
 * Default filesystem-fallback adapter (dev/tests). Writes AES-256-GCM ciphertext
 * under FILE_STORAGE_DIR at the org-namespaced key path. The file layout is
 * `[12-byte IV][16-byte auth tag][ciphertext]` so the bytes on disk are never the
 * plaintext file (encrypt-at-rest). `backend` is reported as 'filesystem' ('s3' for
 * the prod binding behind the SAME port — not built tonight).
 */
@Injectable()
export class FilesystemObjectStorageAdapter implements FileObjectStoragePort {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async put(input: FileObjectStoragePutInput): Promise<FileObjectStoragePutResult> {
    const path = this.pathFor(input.key);
    await mkdir(dirname(path), { recursive: true });
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(
      'aes-256-gcm',
      Buffer.from(this.env.fileEncKey),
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

  async get(input: FileObjectStorageGetInput): Promise<Uint8Array | null> {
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
        Buffer.from(this.env.fileEncKey),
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
      // null so the caller (the serve integrity check) treats it as unreadable
      // rather than throwing; the integrity routine flags it as a mismatch.
      return null;
    }
  }

  async delete(input: FileObjectStorageDeleteInput): Promise<void> {
    const path = this.pathFor(input.key);
    // idempotent: rm with force never throws on a missing path (exactly-once rule).
    await rm(path, { force: true });
  }

  /** Resolve a key to an on-disk path, guarding against traversal out of the root. */
  private pathFor(key: string): string {
    const root = normalize(this.env.fileStorageDir);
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
