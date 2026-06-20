import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../common/tokens';
import { ERASED_SUBJECT_REFERENCE_PORT } from '../../data-rights-completeness/data-rights-completeness.tokens';
import {
  type ErasedSubjectReferencePort,
  subjectPseudonym,
} from '../../data-rights-completeness/domain/erased-subject-reference';
import type { LegalHoldPort } from '../../legal-hold/domain/legal-hold';
import { LEGAL_HOLD_PORT } from '../../legal-hold/legal-hold.tokens';
import { CRYPTO_SHRED, DATA_EXPORT_REPOSITORY, ERASURE_REPOSITORY } from '../consent.tokens';
import type { CryptoShredPort, DataExportRepository, ErasureRepository } from '../domain/ports';
import { SubjectDataRegistry } from './subject-data.registry';

/**
 * Job-side: render a subject's personal data unrecoverable (FR-008). 037 hardens it for the worker:
 *  1. short-circuit if already `completed` (idempotent re-run — no second copy, no partial re-erase);
 *  2. SUSPEND under an active legal hold — set `held`, never `completed`/`failed` (FR-010);
 *  3. cancel any in-flight export and scrub every produced copy BEFORE completion so no cleartext copy
 *     of the subject survives (FR-015);
 *  4. crypto-shred the key + fan out across every registered eraser;
 *  5. mint the stable `ErasedSubjectReference` pseudonym (FR-009) so retained audit refs resolve on read;
 *  6. mark `completed`.
 * The append-only consent + audit history is deliberately preserved (Art. VI ↔ II).
 */
@Injectable()
export class ErasureExecutor {
  constructor(
    @Inject(ERASURE_REPOSITORY) private readonly erasures: ErasureRepository,
    @Inject(DATA_EXPORT_REPOSITORY) private readonly exports: DataExportRepository,
    @Inject(CRYPTO_SHRED) private readonly shred: CryptoShredPort,
    private readonly registry: SubjectDataRegistry,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LEGAL_HOLD_PORT) private readonly holds: LegalHoldPort,
    @Inject(ERASED_SUBJECT_REFERENCE_PORT)
    private readonly references: ErasedSubjectReferencePort,
  ) {}

  async execute(tenantId: string, requestId: string): Promise<void> {
    const req = await this.erasures.findById(tenantId, requestId);
    if (!req || req.status === 'completed') return; // idempotent short-circuit (no second copy)
    const now = this.clock.now();

    // (2) An active hold suspends the erasure — never carry it out (FR-010). Recorded `held`, observable.
    const activeHold = await this.holds.findActiveForSubject(tenantId, req.subjectId);
    if (activeHold) {
      if (req.status !== 'held') {
        await this.erasures.markHeld(tenantId, requestId, now);
        await this.audit.record({
          action: 'data_rights.erasure_held',
          tenantId,
          actorId: req.subjectId,
          resource: 'erasure',
          resourceId: requestId,
          occurredAt: now,
        });
      }
      return;
    }

    try {
      // (3) Cancel any in-flight export + scrub every produced copy BEFORE completion (FR-015).
      await this.exports.cancelInflightForSubject(tenantId, req.subjectId, now);
      await this.exports.scrubForSubject(tenantId, req.subjectId);

      // (4) Crypto-shred the per-subject key, then fan out across every registered eraser.
      await this.shred.destroyKey(tenantId, req.subjectId, now);
      for (const eraser of this.registry.erasersList()) {
        await eraser.erase(tenantId, req.subjectId, now);
      }

      // (5) Mint the stable pseudonym so retained audit references resolve on read (FR-009).
      const pseudonym = subjectPseudonym(tenantId, req.subjectId);
      await this.references.mint(tenantId, req.subjectId, pseudonym, now);
      await this.audit.record({
        action: 'data_rights.audit_references_resolved',
        tenantId,
        actorId: req.subjectId,
        resource: 'erasure',
        resourceId: requestId,
        occurredAt: now,
      });

      // (6) Done.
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
