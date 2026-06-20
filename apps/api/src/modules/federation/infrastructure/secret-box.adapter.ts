import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../../config/app-config.service';
import type { SecretBoxPort } from '../domain/ports';

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;
const TAG_LEN = 16;
const VERSION = 0x01; // ciphertext format version byte (future key-rotation friendly)

/**
 * Authenticated encryption-at-rest for IdP client secrets + TOTP seeds (040 FR-017, Art. V). AES-256-GCM
 * with a per-message random IV; the 32-byte key is derived from the configured FEDERATION_SECRET_BOX_KEY
 * via SHA-256 (accepts an arbitrary-length env key). Ciphertext layout: [version | iv(12) | tag(16) |
 * ciphertext]. `open` verifies the GCM tag and throws on any tamper — plaintext is NEVER logged.
 */
@Injectable()
export class SecretBoxAdapter implements SecretBoxPort {
  private readonly key: Buffer;

  constructor(config: AppConfigService) {
    // Derive a fixed 32-byte key from the configured secret (any length env value is accepted).
    this.key = createHash('sha256').update(config.federationSecretBoxKey).digest();
  }

  seal(plaintext: string): Buffer {
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv(ALGO, this.key, iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([Buffer.from([VERSION]), iv, tag, enc]);
  }

  open(ciphertext: Buffer): string {
    if (ciphertext.length < 1 + IV_LEN + TAG_LEN || ciphertext[0] !== VERSION) {
      throw new Error('Invalid sealed value');
    }
    const iv = ciphertext.subarray(1, 1 + IV_LEN);
    const tag = ciphertext.subarray(1 + IV_LEN, 1 + IV_LEN + TAG_LEN);
    const enc = ciphertext.subarray(1 + IV_LEN + TAG_LEN);
    const decipher = createDecipheriv(ALGO, this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  }
}
