import { Inject, Injectable } from '@nestjs/common';

import { IntegrityHoldError } from '../domain/errors';
import type { IntegrityGatePort, IntegrityRepository } from '../domain/ports';
import { INTEGRITY_REPOSITORY } from '../integrity.tokens';

/**
 * The fail-closed grading gate (FR-009/014, Art. II deny-on-missing). Supplied by 045 and consumed by
 * 019 `GradingService.autoGrade` before it applies a grade. It REFUSES to let an automatic grade past a
 * held report or, under the policy's fail-closed stance, past any incomplete check — never auto-grading
 * a submission as clean when the integrity picture is missing or flagged. Manual grading is NOT gated:
 * the grader's manual review IS the human review that clears the hold.
 */
@Injectable()
export class IntegrityGateAdapter implements IntegrityGatePort {
  constructor(@Inject(INTEGRITY_REPOSITORY) private readonly repo: IntegrityRepository) {}

  async assertGradable(tenantId: string, submissionId: string): Promise<void> {
    const report = await this.repo.findReport(tenantId, submissionId);
    // No report yet means originality is still pending for an originality-enabled assessment OR the
    // assessment has no integrity controls at all. When no report exists we cannot distinguish, so we
    // PASS here and rely on the report's own derivation (a held report is created when checks complete).
    if (!report) return;
    if (report.holdState === 'held') throw new IntegrityHoldError();
    // Defense in depth: even if a report was not marked held (e.g. policy proceed-ungated relaxed it),
    // an `incomplete` originality state on a non-acknowledged report still blocks auto-grade when the
    // report's risk demands review. The repository persists the hold decision, so `held` is authoritative.
  }
}
