/**
 * 045 academic-integrity — pure domain value objects + derivation rules. No NestJS / Prisma / I/O.
 * These encode the FIXED product decisions: fail-closed-on-incomplete, threshold flagging, the closed
 * anomaly set, and the corpus/stance enums.
 */

// ── Enums ────────────────────────────────────────────────────────────────────

/** The comparison corpus for originality checking (FR-015). Default is external-only. */
export const CORPUS_MODES = ['external_only', 'external_plus_peer'] as const;
export type CorpusMode = (typeof CORPUS_MODES)[number];
export const isCorpusMode = (v: string): v is CorpusMode =>
  (CORPUS_MODES as readonly string[]).includes(v);

/** The provider-unavailable stance (FR-014). Default fail-closed protects certificate-bearing grades. */
export const PROVIDER_STANCES = ['fail_closed', 'proceed_ungated'] as const;
export type ProviderStance = (typeof PROVIDER_STANCES)[number];
export const isProviderStance = (v: string): v is ProviderStance =>
  (PROVIDER_STANCES as readonly string[]).includes(v);

/** Overall risk on a report, derived from the originality results + anomaly flags (FR-004). */
export const RISK_LEVELS = ['clear', 'low', 'medium', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

/** Rollup state of a report's originality checks (FR-006/014). */
export const ORIGINALITY_STATES = ['pending', 'partial', 'complete', 'incomplete'] as const;
export type OriginalityRollupState = (typeof ORIGINALITY_STATES)[number];

/** Per-answer originality result state (FR-006). `incomplete` is recorded, never dropped. */
export type ResultState = 'pending' | 'complete' | 'incomplete';

/** The hold lifecycle on a report (FR-009). `held` gates auto-grade until a grader acknowledges. */
export type HoldState = 'none' | 'held' | 'acknowledged';

/**
 * Closed set of human-readable anomaly kinds (FR-005). A vendor's raw signals are reduced to these and
 * nothing else — the grader never sees raw provider evidence shapes outside this set.
 */
export const ANOMALY_KINDS = [
  'left_assessment',
  'no_face',
  'multiple_faces',
  'identity_unconfirmed',
  'abnormal_pattern',
] as const;
export type AnomalyKind = (typeof ANOMALY_KINDS)[number];
export const isAnomalyKind = (v: string): v is AnomalyKind =>
  (ANOMALY_KINDS as readonly string[]).includes(v);

/** Anomaly kinds that on their own force a report to high risk (presence-of-another / impersonation). */
const BLOCKING_ANOMALIES: ReadonlySet<AnomalyKind> = new Set<AnomalyKind>([
  'multiple_faces',
  'identity_unconfirmed',
]);

// ── SimilarityScore ───────────────────────────────────────────────────────────

/** Always clamp + round a raw provider similarity into `[0,100]`. Pure. */
export const clampPct = (n: number): number => {
  if (Number.isNaN(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
};

// ── deriveRisk ────────────────────────────────────────────────────────────────

export interface RiskInputResult {
  readonly similarityPct: number | null;
  readonly state: ResultState;
}

export interface RiskInputFlag {
  readonly kind: AnomalyKind;
}

export interface RiskPolicy {
  readonly flagSimilarityPct: number;
  readonly providerUnavailableStance: ProviderStance;
}

/**
 * Pure risk reducer (FR-004/014). The ordering is deliberate and fail-closed:
 *  - `high` if any complete result is at/above the flag threshold, OR any blocking anomaly is present.
 *  - any anomaly flag at all raises risk to at least `medium`.
 *  - under `fail_closed`, any `incomplete` check raises risk to at least `medium` (deny-on-missing).
 *  - `clear` ONLY when every result is `complete` and below threshold and there are no flags.
 *  - otherwise `low` (e.g. a near-threshold complete result with no flags).
 */
export const deriveRisk = (
  results: readonly RiskInputResult[],
  flags: readonly RiskInputFlag[],
  policy: RiskPolicy,
): RiskLevel => {
  const flagged = results.some(
    (r) =>
      r.state === 'complete' &&
      r.similarityPct !== null &&
      r.similarityPct >= policy.flagSimilarityPct,
  );
  const blockingAnomaly = flags.some((f) => BLOCKING_ANOMALIES.has(f.kind));
  if (flagged || blockingAnomaly) return 'high';

  const anyAnomaly = flags.length > 0;
  const anyIncomplete = results.some((r) => r.state === 'incomplete');
  const failClosedHold = anyIncomplete && policy.providerUnavailableStance === 'fail_closed';
  if (anyAnomaly || failClosedHold) return 'medium';

  const allComplete = results.every((r) => r.state === 'complete');
  const nearThreshold = results.some(
    (r) => r.state === 'complete' && r.similarityPct !== null && r.similarityPct > 0,
  );
  if (allComplete && results.length > 0 && nearThreshold) return 'low';
  if (allComplete) return 'clear';
  return 'low';
};

/** Roll the per-answer result states up into the report's `originalityState` (FR-006/014). */
export const deriveOriginalityState = (
  results: readonly RiskInputResult[],
): OriginalityRollupState => {
  if (results.length === 0) return 'pending';
  if (results.some((r) => r.state === 'incomplete')) return 'incomplete';
  if (results.some((r) => r.state === 'pending')) {
    return results.some((r) => r.state === 'complete') ? 'partial' : 'pending';
  }
  return 'complete';
};

// ── deriveAnomalies ───────────────────────────────────────────────────────────

/** A raw provider signal entry. Untrusted shape; only `type` and an optional `detail` are read. */
export interface RawSignal {
  readonly type: string;
  readonly detail?: string;
}

export interface DerivedAnomaly {
  readonly kind: AnomalyKind;
  readonly detail: string | null;
}

/**
 * Map a vendor's raw signal `type` strings to our closed anomaly set (FR-005, D8). Anything that does
 * not map to a known kind is dropped — the grader never sees raw, un-normalised provider signal types.
 */
const SIGNAL_TO_KIND: Readonly<Record<string, AnomalyKind>> = {
  left_assessment: 'left_assessment',
  focus_lost: 'left_assessment',
  away: 'left_assessment',
  tab_switch: 'left_assessment',
  no_face: 'no_face',
  face_absent: 'no_face',
  multiple_faces: 'multiple_faces',
  multiple_people: 'multiple_faces',
  identity_unconfirmed: 'identity_unconfirmed',
  identity_mismatch: 'identity_unconfirmed',
  abnormal_pattern: 'abnormal_pattern',
  paste_burst: 'abnormal_pattern',
  abnormal_timing: 'abnormal_pattern',
};

/** Reduce a list of raw provider signals to deduplicated, human-readable anomaly flags (FR-005). */
export const deriveAnomalies = (signals: readonly RawSignal[]): DerivedAnomaly[] => {
  const byKind = new Map<AnomalyKind, string | null>();
  for (const s of signals) {
    if (typeof s?.type !== 'string') continue;
    const kind = SIGNAL_TO_KIND[s.type];
    if (!kind) continue;
    if (!byKind.has(kind)) {
      byKind.set(kind, typeof s.detail === 'string' && s.detail.length > 0 ? s.detail : null);
    }
  }
  return [...byKind.entries()].map(([kind, detail]) => ({ kind, detail }));
};
