import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * T072 — AES-256-GCM cipher for TOTP secrets at rest (research R4/R15).
 * Key from MFA_ENC_KEY (32 bytes, base64). Stored form:
 * base64(iv[12] | tag[16] | ciphertext). The secret is the ONLY recoverable
 * credential in the system — the server must compute codes (research R15).
 */
const IV_BYTES = 12;
const TAG_BYTES = 16;

@Injectable()
export class SecretCipher {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  encrypt(plaintext: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.env.mfaEncKey, iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, ciphertext]).toString('base64');
  }

  decrypt(encoded: string): string {
    const raw = Buffer.from(encoded, 'base64');
    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);
    const decipher = createDecipheriv('aes-256-gcm', this.env.mfaEncKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
  }
}
