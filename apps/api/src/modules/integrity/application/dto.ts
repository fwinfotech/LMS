import type {
  AnomalyKind,
  HoldState,
  OriginalityRollupState,
  RiskLevel,
} from '../domain/integrity';

/** The full grader-only report view (FR-008). Owner/admin authz only. */
export interface IntegrityReportView {
  readonly submissionId: string;
  readonly assessmentId: string;
  readonly riskLevel: RiskLevel;
  readonly holdState: HoldState;
  readonly originalityState: OriginalityRollupState;
  readonly results: ReadonlyArray<{
    readonly answerRef: string;
    readonly similarityPct: number | null;
    readonly matchedSources: readonly unknown[];
    readonly state: 'pending' | 'complete' | 'incomplete';
  }>;
  readonly anomalyFlags: ReadonlyArray<{
    readonly kind: AnomalyKind;
    readonly detail: string | null;
    readonly observedAt: string;
  }>;
}

/**
 * The learner-facing summary (FR-008/SC-005). Structurally CANNOT carry matched sources, per-source
 * breakdown, raw signals, or any other learner's data — a separate, intentionally narrow shape.
 */
export interface LearnerIntegritySummaryView {
  readonly monitored: boolean;
  readonly originalityChecked: boolean;
  readonly outcome: 'clear' | 'under_review' | 'flagged';
}

export interface SetPolicyInput {
  readonly monitoringRequired: boolean;
  readonly originalityEnabled: boolean;
  readonly corpus: string;
  readonly flagSimilarityPct: number;
  readonly holdFlagged: boolean;
  readonly providerUnavailableStance: string;
}
