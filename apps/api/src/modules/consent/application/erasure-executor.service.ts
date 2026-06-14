import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../common/tokens';
import { CRYPTO_SHRED, ERASURE_REPOSITORY } from '../consent.tokens';
import type { CryptoShredPort, ErasureRepository } from '../domain/ports';
import { SubjectDataRegistry } from './subject-data.registry';

/**
 * Job-side: render a subject's personal data unrecoverable (FR-008) — destroy the crypto-shred key,
 * then run every registered eraser (pseudonymize cleartext PII, scrub export artifacts). The
 * append-only consent + audit history is deliberately preserved (Art. VI ↔ II). Idempotent.
 */
@Injectable()
export class ErasureExecutor {
  constructor(
    @Inject(ERASURE_REPOSITORY) private readonly erasures: ErasureRepository,
    @Inject(CRYPTO_SHRED) private readonly shred: CryptoShredPort,
    private readonly registry: SubjectDataRegistry,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async execute(tenantId: string, requestId: string): Promise<void> {
    const req = await this.erasures.findById(tenantId, requestId);
    if (!req || req.status === 'completed') return;
    const now = this.clock.now();
    try {
      await this.shred.destroyKey(tenantId, req.subjectId, now);
      for (const eraser of this.registry.erasersList()) {
        await eraser.erase(tenantId, req.subjectId, now);
      }
      await this.erasures.complete(tenantId, requestId, now);
      await this.audit.record({
        action: 'data_rights.erasure_completed',
        tenantId,
        actorId: req.subjectId,
        resource: 'erasure',
        resourceId: requestId,
        occurredAt: now,
      });
    } catch (e) {
      await this.erasures.fail(
        tenantId,
        requestId,
        e instanceof Error ? e.message : String(e),
        now,
      );
      throw e;
    }
  }
}
