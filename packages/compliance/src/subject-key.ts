import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

import type { KekProvider } from './ports';

/**
 * Default {@link KekProvider} using Node crypto AES-256-GCM (057, FR-021/FR-045). A per-subject 256-bit
 * data key is generated, then wrapped (encrypted) under a workspace KEK derived from a server master
 * secret. The wrapped form `iv:tag:ciphertext` (base64) is all that is persisted; the plaintext data
 * key only ever exists transiently in memory. Crypto-shred destroys the wrapped key, after which no
 * unwrap can succeed and the subject's encrypted content is permanently unrecoverable.
 */
export class NodeKekProvider implements KekProvider {
  constructor(private readonly masterSecret: string) {}

  /** Derive a deterministic per-workspace KEK from the master secret (so each tenant has its own KEK). */
  private kek(workspaceId: string): Buffer {
    return createHash('sha256').update(`${this.masterSecret}|kek|${workspaceId}`).digest();
  }

  wrapNewKey(workspaceId: string): { wrapped: string; dataKey: Buffer } {
    const dataKey = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.kek(workspaceId), iv);
    const ct = Buffer.concat([cipher.update(dataKey), cipher.final()]);
    const tag = cipher.getAuthTag();
    const wrapped = [iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
    return { wrapped, dataKey };
  }

  unwrap(workspaceId: string, wrapped: string): Buffer | null {
    try {
      const [ivB64, tagB64, ctB64] = wrapped.split(':');
      if (!ivB64 || !tagB64 || !ctB64) return null;
      const decipher = createDecipheriv('aes-256-gcm', this.kek(workspaceId), Buffer.from(ivB64, 'base64'));
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]);
    } catch {
      return null; // shredded / corrupt / wrong KEK ⇒ unrecoverable.
    }
  }
}

/** Encrypt arbitrary subject content under a data key (AES-256-GCM), returning the envelope string. */
export function encryptContent(dataKey: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
}

/** Decrypt subject content; returns null when the key is wrong/shredded (unreadable). */
export function decryptContent(dataKey: Buffer, envelope: string): string | null {
  try {
    const [ivB64, tagB64, ctB64] = envelope.split(':');
    if (!ivB64 || !tagB64 || !ctB64) return null;
    const decipher = createDecipheriv('aes-256-gcm', dataKey, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
