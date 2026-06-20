import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { ValidationFailedError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { AssessmentsService } from '../../assessments/application/assessments.service';
import type { Principal } from '../../auth/application/policy.service';
import { ConsentService } from '../../consent/application/consent.service';
import { MediaAvailabilityAdapter } from '../../media/infrastructure/default-adapters';
import { SubmissionsService } from '../../submissions/application/submissions.service';
import {
  IntegrityForbiddenError,
  IntegrityReportNotFoundError,
  MonitoringNotRequiredError,
  NotHeldError,
  ProctoringConsentRequiredError,
  SessionAlreadyStartedError,
} from '../domain/errors';
import {
  type AnomalyKind,
  clampPct,
  type CorpusMode,
  deriveAnomalies,
  deriveOriginalityState,
  deriveRisk,
  isCorpusMode,
  isProviderStance,
  type ProviderStance,
} from '../domain/integrity';
import type {
  IntegrityPolicyData,
  IntegrityRepository,
  OriginalityProviderPort,
  PeerCorpusLookupPort,
  ProctoringProviderPort,
  SaveResultArg,
} from '../domain/ports';
import {
  INTEGRITY_REPOSITORY,
  ORIGINALITY_PROVIDER,
  PEER_CORPUS_LOOKUP,
  PROCTORING_PROVIDER,
} from '../integrity.tokens';
import type { IntegrityReportView, LearnerIntegritySummaryView, SetPolicyInput } from './dto';

/** The default policy returned when an assessment has no stored policy (privacy-conservative defaults). */
const defaultPolicy = (tenantId: string, assessmentId: string): IntegrityPolicyData => ({
  id: '',
  tenantId,
  assessmentId,
  monitoringRequired: false,
  originalityEnabled: false,
  corpus: 'external_only',
  flagSimilarityPct: 80,
  holdFlagged: true,
  providerUnavailableStance: 'fail_closed',
});

/**
 * 045 academic-integrity use cases (Art. III — no HTTP/SQL/Redis). Owner authz via 017 `getForAuthor`;
 * the biometric-proctoring consent gate (FR-007); the fail-closed originality pipeline (FR-006/014);
 * grader/learner read-model split (FR-008). The grading gate lives in `IntegrityGateAdapter`.
 */
@Injectable()
export class IntegrityService {
  constructor(
    @Inject(INTEGRITY_REPOSITORY) private readonly repo: IntegrityRepository,
    private readonly assessments: AssessmentsService,
    private readonly submissions: SubmissionsService,
    private readonly consent: ConsentService,
    private readonly media: MediaAvailabilityAdapter,
    @Inject(PROCTORING_PROVIDER) private readonly proctoring: ProctoringProviderPort,
    @Inject(ORIGINALITY_PROVIDER) private readonly originality: OriginalityProviderPort,
    @Inject(PEER_CORPUS_LOOKUP) private readonly peerCorpus: PeerCorpusLookupPort,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  // ── Policy (instructor) ───────────────────────────────────────────────────

  /** Author/replace the per-assessment integrity policy. Owner/admin authz via 017 `getForAuthor`. */
  async setPolicy(actor: Principal, assessmentId: string, input: SetPolicyInput) {
    await this.assertCourseAuthority(actor, assessmentId);
    const corpus = this.parseCorpus(input.corpus);
    const stance = this.parseStance(input.providerUnavailableStance);
    if (input.flagSimilarityPct < 0 || input.flagSimilarityPct > 100) {
      throw new ValidationFailedError('flagSimilarityPct must be between 0 and 100', [
        { field: 'flagSimilarityPct', message: 'out_of_range' },
      ]);
    }
    const stored = await this.repo.upsertPolicy({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      assessmentId,
      monitoringRequired: input.monitoringRequired,
      originalityEnabled: input.originalityEnabled,
      corpus,
      flagSimilarityPct: input.flagSimilarityPct,
      holdFlagged: input.holdFlagged,
      providerUnavailableStance: stance,
      now: this.clock.now(),
    });
    return policyView(stored);
  }

  /** Read the policy; returns the stored policy or the privacy-conservative defaults. Owner/admin authz. */
  async getPolicy(actor: Principal, assessmentId: string) {
    await this.assertCourseAuthority(actor, assessmentId);
    const stored = await this.repo.findPolicy(actor.tenantId, assessmentId);
    return policyView(stored ?? defaultPolicy(actor.tenantId, assessmentId));
  }

  // ── Monitored attempt (learner) ───────────────────────────────────────────

  /**
   * Start a monitored session for the authenticated learner (FR-007). The consent gate is the heart of
   * this slice: an org mandate (`monitoringRequired`) NEVER substitutes for the learner's own
   * `proctoring_capture` consent. No provider session and no monitoring record are created when consent
   * is absent — the learner is told why and the monitored attempt simply does not start.
   */
  async startMonitoredAttempt(actor: Principal, assessmentId: string) {
    // Enrolled + published gate (also delivers pre-attempt disclosure, FR-013).
    const learnerView = await this.assessments.getForLearner(actor, assessmentId);
    const policy =
      (await this.repo.findPolicy(actor.tenantId, assessmentId)) ??
      defaultPolicy(actor.tenantId, assessmentId);
    if (!policy.monitoringRequired) throw new MonitoringNotRequiredError();

    // FR-007 fail-closed: biometric/webcam capture requires the INDIVIDUAL learner's consent. The org
    // policy above can mandate monitoring, but it cannot capture for a non-consenting learner.
    const consented = await this.consent.isGranted(
      actor.tenantId,
      actor.accountId,
      'proctoring_capture',
    );
    if (!consented) throw new ProctoringConsentRequiredError();

    // Idempotent on a retried attempt-start (Idempotency-Key returns the same session).
    const existing = await this.repo.findMonitoringByLearner(
      actor.tenantId,
      assessmentId,
      actor.accountId,
    );
    if (existing && existing.status === 'started') {
      throw new SessionAlreadyStartedError();
    }

    const { sessionRef } = await this.proctoring.startSession({
      tenantId: actor.tenantId,
      assessmentId,
      learnerId: actor.accountId,
    });
    await this.repo.startMonitoring({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      assessmentId,
      learnerId: actor.accountId,
      submissionId: null,
      providerSessionRef: sessionRef,
      now: this.clock.now(),
    });

    const originalityChecked = policy.originalityEnabled;
    return {
      sessionRef,
      lockdown: true,
      controls: { monitored: true, originalityChecked },
      courseId: learnerView.courseId,
    };
  }

  // ── Originality pipeline (the job-handler use case) ───────────────────────

  /**
   * Run originality checking for one received submission (FR-002/003/006/014). Loads the submission's
   * typed answers + AV-cleared file refs, scores each through the swappable provider, and ASSEMBLES a
   * single report. A provider that is slow/partial/unavailable yields an `incomplete` result that is
   * PERSISTED (never dropped). Under the policy's fail-closed stance, any incomplete check holds the
   * report from auto-grading. Re-running is idempotent — one report, one result per answerRef (FR-011).
   */
  async runOriginality(tenantId: string, submissionId: string): Promise<void> {
    const submission = await this.submissions.rawById(tenantId, submissionId);
    if (!submission) return; // submission gone / wrong tenant — nothing to check
    const policy =
      (await this.repo.findPolicy(tenantId, submission.assessmentId)) ??
      defaultPolicy(tenantId, submission.assessmentId);
    if (!policy.originalityEnabled) return; // policy says no originality checking

    const peerCorpusRef =
      policy.corpus === 'external_plus_peer'
        ? await this.peerCorpus.corpusRef(tenantId, submission.assessmentId)
        : undefined;

    const checkable = collectCheckableAnswers(submission.answers, submission.fileAssetIds);
    // Filter out file answers whose asset is not AV-cleared (only safety-cleared files are checked).
    const unavailable = await this.media.unavailable(tenantId, submission.fileAssetIds);
    const unavailableSet = new Set(unavailable);

    const results: SaveResultArg[] = [];
    for (const ans of checkable) {
      if (ans.assetId && unavailableSet.has(ans.assetId)) {
        // The file is not safety-cleared/available; mark the check incomplete, never silently drop it.
        results.push({
          answerRef: ans.answerRef,
          similarityPct: null,
          matchedSources: [],
          state: 'incomplete',
        });
        continue;
      }
      const scored = await this.originality.score({
        tenantId,
        content: ans.content,
        answerRef: ans.answerRef,
        corpus: policy.corpus,
        ...(peerCorpusRef !== undefined ? { peerCorpusRef } : {}),
      });
      results.push({
        answerRef: ans.answerRef,
        similarityPct:
          scored.state === 'complete' && scored.similarityPct !== null
            ? clampPct(scored.similarityPct)
            : null,
        matchedSources: scored.matchedSources,
        state: scored.state,
      });
    }

    await this.assembleReport(
      tenantId,
      submission.assessmentId,
      submissionId,
      policy,
      results,
      null,
    );
  }

  /**
   * Record post-attempt monitoring signals from a provider callback (FR-005). Reduces the raw vendor
   * signals to the closed anomaly set, attaches the flags to the report, and re-derives risk. An
   * `incomplete` monitoring outcome under fail-closed holds the report.
   */
  async recordAttemptSignals(input: {
    tenantId: string;
    submissionId: string;
    assessmentId: string;
    rawSignals: { type: string; detail?: string }[];
    monitoringComplete: boolean;
  }): Promise<void> {
    const submission = await this.submissions.rawById(input.tenantId, input.submissionId);
    if (!submission) return;
    const policy =
      (await this.repo.findPolicy(input.tenantId, submission.assessmentId)) ??
      defaultPolicy(input.tenantId, submission.assessmentId);
    const anomalies = deriveAnomalies(input.rawSignals);
    // Preserve any originality results already on the report when re-deriving.
    const existing = await this.repo.findReport(input.tenantId, input.submissionId);
    const results: SaveResultArg[] =
      existing?.results.map((r) => ({
        answerRef: r.answerRef,
        similarityPct: r.similarityPct,
        matchedSources: r.matchedSources,
        state: r.state,
      })) ?? [];
    // An incomplete monitoring outcome under fail-closed is itself a fail-closed signal: add a synthetic
    // incomplete result so deriveRisk/originalityState reflect the missing monitoring (deny-on-missing).
    if (!input.monitoringComplete) {
      results.push({
        answerRef: 'monitoring',
        similarityPct: null,
        matchedSources: [],
        state: 'incomplete',
      });
    }
    await this.assembleReport(
      input.tenantId,
      submission.assessmentId,
      input.submissionId,
      policy,
      results,
      anomalies,
    );
  }

  // ── Reads (grader / learner) ──────────────────────────────────────────────

  /** Full grader-only report (FR-008). Owner/admin authz via the submission's assessment. */
  async getReportForGrader(actor: Principal, submissionId: string): Promise<IntegrityReportView> {
    const submission = await this.submissions.rawById(actor.tenantId, submissionId);
    if (!submission) throw new IntegrityReportNotFoundError('Submission not found');
    await this.assertCourseAuthority(actor, submission.assessmentId);
    const report = await this.repo.findReport(actor.tenantId, submissionId);
    if (!report) throw new IntegrityReportNotFoundError();
    return {
      submissionId: report.submissionId,
      assessmentId: report.assessmentId,
      riskLevel: report.riskLevel,
      holdState: report.holdState,
      originalityState: report.originalityState,
      results: report.results.map((r) => ({
        answerRef: r.answerRef,
        similarityPct: r.similarityPct,
        matchedSources: r.matchedSources,
        state: r.state,
      })),
      anomalyFlags: report.flags.map((f) => ({
        kind: f.kind,
        detail: f.detail,
        observedAt: f.observedAt.toISOString(),
      })),
    };
  }

  /**
   * Learner-facing summary (FR-008/SC-005). Own-submission authz only. The projection is a separate,
   * intentionally narrow shape that CANNOT carry matched sources, per-source breakdown, raw signals, or
   * any other learner's data — the learner only sees that monitoring/originality applied + a coarse
   * outcome sufficient to contest a flag.
   */
  async getSummaryForLearner(
    actor: Principal,
    submissionId: string,
  ): Promise<LearnerIntegritySummaryView> {
    const submission = await this.submissions.rawById(actor.tenantId, submissionId);
    if (!submission) throw new IntegrityReportNotFoundError('Submission not found');
    if (submission.learnerId !== actor.accountId) {
      throw new IntegrityForbiddenError('You can only view your own integrity summary');
    }
    const policy =
      (await this.repo.findPolicy(actor.tenantId, submission.assessmentId)) ??
      defaultPolicy(actor.tenantId, submission.assessmentId);
    const report = await this.repo.findReport(actor.tenantId, submissionId);
    const outcome = summaryOutcome(report?.riskLevel, report?.holdState);
    return {
      monitored: policy.monitoringRequired,
      originalityChecked: policy.originalityEnabled,
      outcome,
    };
  }

  // ── Grader actions (acknowledge / override) ───────────────────────────────

  /** Acknowledge a held report so a grade can be finalized (FR-009/012). Re-ack is a no-op. */
  async acknowledgeReport(actor: Principal, submissionId: string): Promise<IntegrityReportView> {
    const submission = await this.submissions.rawById(actor.tenantId, submissionId);
    if (!submission) throw new IntegrityReportNotFoundError('Submission not found');
    await this.assertCourseAuthority(actor, submission.assessmentId);
    const report = await this.repo.findReport(actor.tenantId, submissionId);
    if (!report) throw new IntegrityReportNotFoundError();
    if (report.holdState === 'acknowledged') {
      // Already acknowledged — idempotent no-op, no duplicate audit.
      return this.getReportForGrader(actor, submissionId);
    }
    if (report.holdState !== 'held') throw new NotHeldError();
    const updated = await this.repo.acknowledge(
      actor.tenantId,
      submissionId,
      actor.accountId,
      this.clock.now(),
    );
    await this.audit.record({
      action: 'integrity.report.acknowledged',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'submission',
      resourceId: submissionId,
      occurredAt: this.clock.now(),
    });
    return this.toReportView(updated);
  }

  /** Override a hold without a clean report (e.g. confirmed false positive) (FR-009/012). */
  async overrideHold(
    actor: Principal,
    submissionId: string,
    reason: string,
  ): Promise<IntegrityReportView> {
    if (!reason || reason.trim().length === 0) {
      throw new ValidationFailedError('A reason is required to override an integrity hold', [
        { field: 'reason', message: 'required' },
      ]);
    }
    const submission = await this.submissions.rawById(actor.tenantId, submissionId);
    if (!submission) throw new IntegrityReportNotFoundError('Submission not found');
    await this.assertCourseAuthority(actor, submission.assessmentId);
    const report = await this.repo.findReport(actor.tenantId, submissionId);
    if (!report) throw new IntegrityReportNotFoundError();
    const updated =
      report.holdState === 'acknowledged'
        ? report
        : await this.repo.overrideHold(
            actor.tenantId,
            submissionId,
            actor.accountId,
            this.clock.now(),
          );
    await this.audit.record({
      action: 'integrity.hold.overridden',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'submission',
      resourceId: submissionId,
      metadata: { reason: reason.trim() },
      occurredAt: this.clock.now(),
    });
    return this.toReportView(updated);
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /** Re-derive + persist exactly one report from the supplied results + flags (FR-004/011/014). */
  private async assembleReport(
    tenantId: string,
    assessmentId: string,
    submissionId: string,
    policy: IntegrityPolicyData,
    results: readonly SaveResultArg[],
    overrideFlags: readonly { kind: AnomalyKind; detail: string | null }[] | null,
  ): Promise<void> {
    const existing = await this.repo.findReport(tenantId, submissionId);
    const flags =
      overrideFlags ?? existing?.flags.map((f) => ({ kind: f.kind, detail: f.detail })) ?? [];
    const riskLevel = deriveRisk(
      results.map((r) => ({ similarityPct: r.similarityPct, state: r.state })),
      flags,
      {
        flagSimilarityPct: policy.flagSimilarityPct,
        providerUnavailableStance: policy.providerUnavailableStance,
      },
    );
    const originalityState = deriveOriginalityState(
      results
        .filter((r) => r.answerRef !== 'monitoring')
        .map((r) => ({ similarityPct: r.similarityPct, state: r.state })),
    );
    // The hold decision: held when the policy holds flagged results AND risk is medium+ (a flag or a
    // fail-closed incomplete). Never demote an already-acknowledged report (Art. II — only a grader clears).
    const shouldHold = policy.holdFlagged && (riskLevel === 'high' || riskLevel === 'medium');
    const hold = existing?.holdState === 'acknowledged' ? false : shouldHold;

    await this.repo.deriveReport({
      reportId: existing?.id ?? this.ids.uuid(),
      tenantId,
      submissionId,
      assessmentId,
      riskLevel,
      originalityState,
      hold,
      results: [...results],
      flags: [...flags],
      resultIdFor: () => this.ids.uuid(),
      flagId: () => this.ids.uuid(),
      now: this.clock.now(),
    });
  }

  private toReportView(report: import('../domain/ports').IntegrityReportData): IntegrityReportView {
    return {
      submissionId: report.submissionId,
      assessmentId: report.assessmentId,
      riskLevel: report.riskLevel,
      holdState: report.holdState,
      originalityState: report.originalityState,
      results: report.results.map((r) => ({
        answerRef: r.answerRef,
        similarityPct: r.similarityPct,
        matchedSources: r.matchedSources,
        state: r.state,
      })),
      anomalyFlags: report.flags.map((f) => ({
        kind: f.kind,
        detail: f.detail,
        observedAt: f.observedAt.toISOString(),
      })),
    };
  }

  /** Owner/admin authz: 017 `getForAuthor` throws ForbiddenError unless the actor owns/admins the course. */
  private async assertCourseAuthority(actor: Principal, assessmentId: string): Promise<void> {
    try {
      await this.assessments.getForAuthor(actor, assessmentId);
    } catch (e) {
      // Surface a feature-typed forbidden; 404s (assessment not in tenant) propagate as-is.
      if (e instanceof Error && e.name === 'ForbiddenError') throw new IntegrityForbiddenError();
      throw e;
    }
  }

  private parseCorpus(v: string): CorpusMode {
    if (!isCorpusMode(v)) {
      throw new ValidationFailedError('Unknown corpus', [{ field: 'corpus', message: 'invalid' }]);
    }
    return v;
  }

  private parseStance(v: string): ProviderStance {
    if (!isProviderStance(v)) {
      throw new ValidationFailedError('Unknown provider stance', [
        { field: 'providerUnavailableStance', message: 'invalid' },
      ]);
    }
    return v;
  }
}

// ── Pure helpers ───────────────────────────────────────────────────────────────

interface CheckableAnswer {
  readonly answerRef: string;
  readonly content: string;
  readonly assetId?: string;
}

/** Build the set of checkable answers: one per typed answer + one per uploaded file asset (FR-002). */
export const collectCheckableAnswers = (
  answers: ReadonlyArray<{ questionId: string; response: (number | string)[] }>,
  fileAssetIds: readonly string[],
): CheckableAnswer[] => {
  const out: CheckableAnswer[] = [];
  for (const a of answers) {
    const text = a.response
      .filter((r) => typeof r === 'string')
      .join('\n')
      .trim();
    if (text.length > 0) out.push({ answerRef: `text:${a.questionId}`, content: text });
  }
  for (const assetId of fileAssetIds) {
    out.push({ answerRef: `file:${assetId}`, content: `file:${assetId}`, assetId });
  }
  return out;
};

const policyView = (p: IntegrityPolicyData) => ({
  assessmentId: p.assessmentId,
  monitoringRequired: p.monitoringRequired,
  originalityEnabled: p.originalityEnabled,
  corpus: p.corpus,
  flagSimilarityPct: p.flagSimilarityPct,
  holdFlagged: p.holdFlagged,
  providerUnavailableStance: p.providerUnavailableStance,
});

/** Map the (grader-only) risk/hold to a coarse learner-facing outcome (FR-008). */
const summaryOutcome = (
  risk: string | undefined,
  hold: string | undefined,
): 'clear' | 'under_review' | 'flagged' => {
  if (hold === 'held') return 'under_review';
  if (risk === 'high') return 'flagged';
  if (risk === undefined || risk === 'clear') return 'clear';
  return 'under_review';
};
