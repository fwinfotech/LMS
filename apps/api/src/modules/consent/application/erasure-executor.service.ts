import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../common/tokens';
import { CRYPTO_SHRED, ERASURE_REPOSITORY, SUBJECT_DATA_ERASERS } from '../consent.tokens';
import type { CryptoShredPort, ErasureRepository, SubjectDataEraser } from '../domain/ports';

/**
 * Job-side: render a subject's personal data unrecoverable (FR-008) — destroy the crypto-shred key,
 * then pseudonymize any cleartext PII via the registered erasers. The append-only consent + audit
 * history is deliberately preserved (Art. VI ↔ II reconciliation). Idempotent.
 */
@Injectable()
export class ErasureExecutor {
  constructor(
    @Inject(ERASURE_REPOSITORY) private readonly erasures: ErasureRepository,
    @Inject(CRYPTO_SHRED) private readonly shred: CryptoShredPort,
    @Inject(SUBJECT_DATA_ERASERS) private readonly erasers: readonly SubjectDataEraser[],
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async execute(tenantId: string, requestId: string): Promise<void> {
    const req = await this.erasures.findById(tenantId, requestId);
    if (!req || req.status === 'completed') return;
    const now = this.clock.now();
    try {
      await this.shred.destroyKey(tenantId, req.subjectId, now);
      for (const eraser of this.erasers) await eraser.erase(tenantId, req.subjectId, now);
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
