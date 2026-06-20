import type {
  AnomalyKind,
  CorpusMode,
  HoldState,
  OriginalityRollupState,
  ProviderStance,
  ResultState,
  RiskLevel,
} from './integrity';

// ── Persisted shapes ──────────────────────────────────────────────────────────

export interface IntegrityPolicyData {
  readonly id: string;
  readonly tenantId: string;
  readonly assessmentId: string;
  readonly monitoringRequired: boolean;
  readonly originalityEnabled: boolean;
  readonly corpus: CorpusMode;
  readonly flagSimilarityPct: number;
  readonly holdFlagged: boolean;
  readonly providerUnavailableStance: ProviderStance;
}

export interface OriginalityResultData {
  readonly answerRef: string;
  readonly similarityPct: number | null;
  readonly matchedSources: readonly unknown[];
  readonly state: ResultState;
  readonly checkedAt: Date | null;
}

export interface AnomalyFlagData {
  readonly kind: AnomalyKind;
  readonly detail: string | null;
  readonly observedAt: Date;
}

export interface IntegrityReportData {
  readonly id: string;
  readonly tenantId: string;
  readonly submissionId: string;
  readonly assessmentId: string;
  readonly riskLevel: RiskLevel;
  readonly holdState: HoldState;
  readonly originalityState: OriginalityRollupState;
  readonly acknowledgedBy: string | null;
  readonly results: readonly OriginalityResultData[];
  readonly flags: readonly AnomalyFlagData[];
}

export interface MonitoringRecordData {
  readonly id: string;
  readonly tenantId: string;
  readonly assessmentId: string;
  readonly submissionId: string | null;
  readonly learnerId: string;
  readonly providerSessionRef: string | null;
  readonly consentRecorded: boolean;
  readonly status: 'started' | 'completed' | 'incomplete';
}

// ── Repository port ─────────────────────────────────────────────────────────────

export interface UpsertPolicyArgs {
  readonly id: string;
  readonly tenantId: string;
  readonly assessmentId: string;
  readonly monitoringRequired: boolean;
  readonly originalityEnabled: boolean;
  readonly corpus: CorpusMode;
  readonly flagSimilarityPct: number;
  readonly holdFlagged: boolean;
  readonly providerUnavailableStance: ProviderStance;
  readonly now: Date;
}

export interface SaveResultArg {
  readonly answerRef: string;
  readonly similarityPct: number | null;
  readonly matchedSources: readonly unknown[];
  readonly state: ResultState;
}

export interface DeriveReportArgs {
  readonly reportId: string;
  readonly tenantId: string;
  readonly submissionId: string;
  readonly assessmentId: string;
  readonly riskLevel: RiskLevel;
  readonly originalityState: OriginalityRollupState;
  /** When true the report should become `held` (it was not already acknowledged). */
  readonly hold: boolean;
  /** Per-answer originality results to upsert (race-safe on the unique key). */
  readonly results: readonly SaveResultArg[];
  /** Anomaly flags to (re)set for this report. */
  readonly flags: readonly { kind: AnomalyKind; detail: string | null }[];
  readonly resultIdFor: (answerRef: string) => string;
  readonly flagId: () => string;
  readonly now: Date;
}

export interface StartMonitoringArgs {
  readonly id: string;
  readonly tenantId: string;
  readonly assessmentId: string;
  readonly learnerId: string;
  readonly submissionId: string | null;
  readonly providerSessionRef: string;
  readonly now: Date;
}

export interface IntegrityRepository {
  upsertPolicy(args: UpsertPolicyArgs): Promise<IntegrityPolicyData>;
  findPolicy(tenantId: string, assessmentId: string): Promise<IntegrityPolicyData | null>;

  findMonitoringByLearner(
    tenantId: string,
    assessmentId: string,
    learnerId: string,
  ): Promise<MonitoringRecordData | null>;
  startMonitoring(args: StartMonitoringArgs): Promise<MonitoringRecordData>;

  findReport(tenantId: string, submissionId: string): Promise<IntegrityReportData | null>;
  /** Idempotent re-derivation: one report + one result per answerRef. Emits the outbox event in-tx. */
  deriveReport(args: DeriveReportArgs): Promise<IntegrityReportData>;

  /** Move hold `held → acknowledged`; write the outbox `IntegrityHoldCleared`. Returns the report. */
  acknowledge(
    tenantId: string,
    submissionId: string,
    actorId: string,
    now: Date,
  ): Promise<IntegrityReportData>;
  /** Override the hold (`held → acknowledged`) without a clean report. */
  overrideHold(
    tenantId: string,
    submissionId: string,
    actorId: string,
    now: Date,
  ): Promise<IntegrityReportData>;
}

// ── Provider ports (Art. XII — swappable vendors) ───────────────────────────────

export interface ProctoringStartInput {
  readonly tenantId: string;
  readonly assessmentId: string;
  readonly learnerId: string;
}

export interface ProctoringProviderPort {
  startSession(input: ProctoringStartInput): Promise<{ sessionRef: string }>;
  fetchSignals(tenantId: string, sessionRef: string): Promise<{ type: string; detail?: string }[]>;
}

export interface OriginalityScoreInput {
  readonly tenantId: string;
  readonly content: string;
  readonly answerRef: string;
  readonly corpus: CorpusMode;
  /** Tenant-scoped peer-corpus handle; only ever set when corpus === external_plus_peer (FR-015). */
  readonly peerCorpusRef?: string;
}

export interface OriginalityScoreResult {
  readonly similarityPct: number | null;
  readonly matchedSources: readonly unknown[];
  /** `incomplete` when the provider was slow/partial/unavailable — never throws the check away (FR-006). */
  readonly state: 'complete' | 'incomplete';
}

export interface OriginalityProviderPort {
  score(input: OriginalityScoreInput): Promise<OriginalityScoreResult>;
}

/** Tenant-scoped reference to the owning org's prior submissions; structurally never cross-org (FR-015). */
export interface PeerCorpusLookupPort {
  corpusRef(tenantId: string, assessmentId: string): Promise<string>;
}

/** Supplied by this feature, consumed by 019 grading. Throws IntegrityHoldError when held/incomplete. */
export interface IntegrityGatePort {
  assertGradable(tenantId: string, submissionId: string): Promise<void>;
}
