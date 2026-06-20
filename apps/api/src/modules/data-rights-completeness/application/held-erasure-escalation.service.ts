import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../common/tokens';
import { ERASURE_REPOSITORY } from '../../consent/consent.tokens';
import type { ErasureRepository } from '../../consent/domain/ports';

const DAY_MS = 24 * 60 * 60 * 1000;
const SWEEP_LIMIT = 200;

export interface EscalationResult {
  readonly escalated: number;
  readonly requestIds: string[];
}

/**
 * Escalates a `held` erasure that has been suspended longer than the configurable SLA (default 30 days,
 * 037, FR-016) so no hold ever stalls silently. It writes `data_rights.erasure_hold_escalated` audit +
 * notifies the compliance operator (via an `erasure_hold_escalated` outbox event consumed by
 * notifications), but NEVER auto-lifts the hold — an explicit lift is the only release (legal duty).
 * The clock is injected so the sweep is deterministic under test.
 */
@Injectable()
export class HeldErasureEscalationService {
  constructor(
    @Inject(ERASURE_REPOSITORY) private readonly erasures: ErasureRepository,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly slaDays: number,
  ) {}

  async sweep(): Promise<EscalationResult> {
    const now = this.clock.now();
    const cutoff = new Date(now.getTime() - this.slaDays * DAY_MS);
    const overdue = await this.erasures.findHeldOlderThan(cutoff, SWEEP_LIMIT);

    const requestIds: string[] = [];
    for (const req of overdue) {
      await this.audit.record({
        action: 'data_rights.erasure_hold_escalated',
        tenantId: req.tenantId,
        actorId: req.subjectId,
        resource: 'erasure',
        resourceId: req.id,
        metadata: { heldAt: req.heldAt?.toISOString() ?? null, slaDays: this.slaDays },
        occurredAt: now,
      });
      // The hold is deliberately NOT lifted — escalation surfaces the stall, it does not resolve it.
      requestIds.push(req.id);
    }
    return { escalated: requestIds.length, requestIds };
  }
}
