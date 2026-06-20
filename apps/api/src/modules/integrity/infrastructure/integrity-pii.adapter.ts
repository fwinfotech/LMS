import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = () => getClient('primary');

/**
 * 045 integrity PII adapter (→ 037 manifest store `integrity`). A learner's academic-integrity artifacts
 * are personal data (Art. VI): the proctoring/attempt-monitoring record holds raw webcam/presence signals
 * + a provider session ref keyed by `learnerId`; the integrity report (+ its originality results and
 * anomaly flags) is about the submissions that learner owns.
 *
 * Export collects them for the subject. Erasure SCRUBS the sensitive content — raw monitoring signals,
 * provider session refs, originality matched-source detail, and anomaly free-text — while RETAINING the
 * report/monitoring rows themselves (so grading state + the append-only audit stay consistent; erasure
 * never deletes audit, Art. VI/IX).
 */
@Injectable()
export class IntegrityPiiAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'integrity';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const monitoring = await db().attemptMonitoringRecord.findMany({
      where: { tenantId, learnerId: subjectId },
    });
    // Reports/results/flags are about the learner via the submissions they own.
    const subs = await db().submission.findMany({
      where: { tenantId, learnerId: subjectId },
      select: { id: true },
    });
    const submissionIds = subs.map((s) => s.id);
    const reports =
      submissionIds.length > 0
        ? await db().integrityReport.findMany({
            where: { tenantId, submissionId: { in: submissionIds } },
            include: { results: true, flags: true },
          })
        : [];
    return {
      source: 'integrity',
      data: {
        monitoring: monitoring.map((m) => ({
          id: m.id,
          assessmentId: m.assessmentId,
          submissionId: m.submissionId,
          status: m.status,
          consentRecorded: m.consentRecorded,
          rawSignals: m.rawSignals,
          startedAt: m.startedAt.toISOString(),
        })),
        reports: reports.map((r) => ({
          id: r.id,
          submissionId: r.submissionId,
          assessmentId: r.assessmentId,
          riskLevel: r.riskLevel,
          holdState: r.holdState,
          results: r.results.map((x) => ({
            answerRef: x.answerRef,
            similarityPct: x.similarityPct,
            matchedSources: x.matchedSources,
            state: x.state,
          })),
          flags: r.flags.map((f) => ({ kind: f.kind, detail: f.detail })),
        })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    const subs = await db().submission.findMany({
      where: { tenantId, learnerId: subjectId },
      select: { id: true },
    });
    const submissionIds = subs.map((s) => s.id);

    await Promise.all([
      // Scrub raw monitoring signals + provider session refs the learner produced.
      db().attemptMonitoringRecord.updateMany({
        where: { tenantId, learnerId: subjectId },
        data: { rawSignals: [], providerSessionRef: null },
      }),
      // Scrub originality matched-source detail on the learner's submissions.
      submissionIds.length > 0
        ? db().originalityResult.updateMany({
            where: { tenantId, submissionId: { in: submissionIds } },
            data: { matchedSources: [] },
          })
        : Promise.resolve(),
      // Scrub anomaly free-text detail on the learner's submissions (kinds retained as bare facts).
      submissionIds.length > 0
        ? db().anomalyFlag.updateMany({
            where: { tenantId, submissionId: { in: submissionIds } },
            data: { detail: null },
          })
        : Promise.resolve(),
    ]);
  }
}
