import { describe, expect, it } from 'vitest';

import {
  IntegrityForbiddenError,
  IntegrityHoldError,
  IntegrityReportNotFoundError,
  MonitoringNotRequiredError,
  NotHeldError,
  ProctoringConsentRequiredError,
  SessionAlreadyStartedError,
} from './domain/errors';
import {
  clampPct,
  deriveAnomalies,
  deriveOriginalityState,
  deriveRisk,
  type RiskInputFlag,
  type RiskInputResult,
  type RiskPolicy,
} from './domain/integrity';

const policy = (over: Partial<RiskPolicy> = {}): RiskPolicy => ({
  flagSimilarityPct: 80,
  providerUnavailableStance: 'fail_closed',
  ...over,
});
const complete = (pct: number): RiskInputResult => ({ similarityPct: pct, state: 'complete' });
const incomplete = (): RiskInputResult => ({ similarityPct: null, state: 'incomplete' });
const pending = (): RiskInputResult => ({ similarityPct: null, state: 'pending' });

describe('045 SimilarityScore.clampPct', () => {
  it('rounds and bounds into [0,100]', () => {
    expect(clampPct(50.4)).toBe(50);
    expect(clampPct(50.6)).toBe(51);
    expect(clampPct(-5)).toBe(0);
    expect(clampPct(140)).toBe(100);
    expect(clampPct(Number.NaN)).toBe(0);
  });
});

describe('045 deriveRisk', () => {
  it('high when any complete result is at/above the flag threshold', () => {
    expect(deriveRisk([complete(80), complete(10)], [], policy())).toBe('high');
    expect(deriveRisk([complete(79)], [], policy())).not.toBe('high');
  });

  it('high when a blocking anomaly is present regardless of similarity', () => {
    expect(deriveRisk([complete(5)], [{ kind: 'multiple_faces' }], policy())).toBe('high');
    expect(deriveRisk([complete(5)], [{ kind: 'identity_unconfirmed' }], policy())).toBe('high');
  });

  it('at least medium when any (non-blocking) anomaly flag is present', () => {
    const flags: RiskInputFlag[] = [{ kind: 'left_assessment' }];
    expect(deriveRisk([complete(5)], flags, policy())).toBe('medium');
  });

  it('FAIL-CLOSED: an incomplete check under fail_closed raises risk to at least medium', () => {
    expect(
      deriveRisk([incomplete()], [], policy({ providerUnavailableStance: 'fail_closed' })),
    ).toBe('medium');
  });

  it('proceed_ungated does not escalate an incomplete check on its own', () => {
    expect(
      deriveRisk([incomplete()], [], policy({ providerUnavailableStance: 'proceed_ungated' })),
    ).not.toBe('medium');
  });

  it('clear only when every result is complete + below threshold + no flags', () => {
    expect(deriveRisk([complete(0), complete(0)], [], policy())).toBe('clear');
    // a near-but-below-threshold complete result with no flags is low, not clear
    expect(deriveRisk([complete(40)], [], policy())).toBe('low');
    // a pending result is never clear
    expect(deriveRisk([pending()], [], policy())).not.toBe('clear');
  });
});

describe('045 deriveOriginalityState', () => {
  it('rolls per-answer states into the report rollup', () => {
    expect(deriveOriginalityState([])).toBe('pending');
    expect(deriveOriginalityState([pending(), pending()])).toBe('pending');
    expect(deriveOriginalityState([complete(1), pending()])).toBe('partial');
    expect(deriveOriginalityState([complete(1), complete(2)])).toBe('complete');
    expect(deriveOriginalityState([complete(1), incomplete()])).toBe('incomplete');
  });
});

describe('045 deriveAnomalies', () => {
  it('maps representative vendor signal types to the closed flag set and dedupes', () => {
    const flags = deriveAnomalies([
      { type: 'focus_lost', detail: 'tab away 12s' },
      { type: 'focus_lost' },
      { type: 'multiple_people' },
      { type: 'identity_mismatch' },
      { type: 'paste_burst' },
    ]);
    const kinds = flags.map((f) => f.kind).sort();
    expect(kinds).toEqual(
      ['abnormal_pattern', 'identity_unconfirmed', 'left_assessment', 'multiple_faces'].sort(),
    );
    expect(flags.find((f) => f.kind === 'left_assessment')?.detail).toBe('tab away 12s');
  });

  it('drops unknown signal types and yields no flag for clean signals', () => {
    expect(deriveAnomalies([{ type: 'heartbeat' }, { type: 'snapshot_ok' }])).toEqual([]);
    expect(deriveAnomalies([])).toEqual([]);
  });
});

describe('045 typed errors carry documented machine codes + kinds', () => {
  it('maps each error to its code/kind', () => {
    expect(new ProctoringConsentRequiredError().code).toBe('consent.proctoring_required');
    expect(new ProctoringConsentRequiredError().kind).toBe('consent_required');
    expect(new MonitoringNotRequiredError().kind).toBe('conflict');
    expect(new SessionAlreadyStartedError().kind).toBe('conflict');
    expect(new NotHeldError().code).toBe('integrity.not_held');
    expect(new IntegrityHoldError().code).toBe('integrity.held');
    expect(new IntegrityHoldError().kind).toBe('conflict');
    expect(new IntegrityForbiddenError().kind).toBe('forbidden');
    expect(new IntegrityReportNotFoundError().kind).toBe('not_found');
  });
});
