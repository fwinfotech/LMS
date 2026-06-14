import { randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { CryptoShredPort } from '../domain/ports';

const db = () => getClient('primary');

/**
 * Per-subject key registry (Art. VI). A real deployment encrypts the subject's PII under this key;
 * destroying it makes that ciphertext unrecoverable (crypto-shredding) without touching the
 * append-only consent/audit history. `isErased` is the tombstone the consent/data-rights flows check.
 */
@Injectable()
export class CryptoShredService implements CryptoShredPort {
  async ensureKey(tenantId: string, subjectId: string): Promise<void> {
    await db().cryptoShredKey.upsert({
      where: { tenantId_subjectId: { tenantId, subjectId } },
      create: { tenantId, subjectId, keyMaterial: randomBytes(32).toString('base64') },
      update: {},
    });
  }

  async destroyKey(tenantId: string, subjectId: string, now: Date): Promise<void> {
    await db().cryptoShredKey.upsert({
      where: { tenantId_subjectId: { tenantId, subjectId } },
      create: { tenantId, subjectId, keyMaterial: null, destroyedAt: now },
      update: { keyMaterial: null, destroyedAt: now },
    });
  }

  async isErased(tenantId: string, subjectId: string): Promise<boolean> {
    const r = await db().cryptoShredKey.findUnique({
      where: { tenantId_subjectId: { tenantId, subjectId } },
    });
    return r !== null && r.destroyedAt !== null;
  }
}
