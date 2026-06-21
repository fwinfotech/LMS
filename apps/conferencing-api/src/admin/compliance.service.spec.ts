/**
 * T043 — US6 PURE unit test (no HTTP/DB; SC-009): the computeHealthScore() formula +
 * the checklist verdict rules. Deterministic + server-side; higher for a well-configured
 * posture, lower for a degraded one; bands by the documented thresholds; DEFAULT-DENY on
 * "compliant" (an unavailable/unknown signal → ATTENTION, never a false PASS).
 */
import { describe, expect, it } from 'vitest';

import {
  band,
  type ComplianceSignals,
  computeChecklist,
  computeHealthScore,
} from './compliance-compute.js';

const WELL_CONFIGURED: ComplianceSignals = {
  retentionConfigured: true,
  consentPolicyCurrent: true,
  mfaPrivilegedEnforced: true,
  auditTrailIntact: true,
  waitingRoomDefaultSafe: true,
  legalHoldAvailable: true,
  operationalHealthValue: 1,
};

describe('computeChecklist — verdict rules (T043, SC-009)', () => {
  it('a well-configured posture → every item PASS', () => {
    const checklist = computeChecklist(WELL_CONFIGURED);
    expect(checklist.items.every((i) => i.status === 'PASS')).toBe(true);
    expect(checklist.summary.pass).toBe(6);
    expect(checklist.summary.attention).toBe(0);
  });

  it('each signal maps to its check, PASS only when explicitly satisfied', () => {
    const checklist = computeChecklist({
      ...WELL_CONFIGURED,
      retentionConfigured: false,
      waitingRoomDefaultSafe: false,
    });
    const byId = new Map(checklist.items.map((i) => [i.id, i]));
    expect(byId.get('retention.configured')?.status).toBe('ATTENTION');
    expect(byId.get('waitingroom.default.safe')?.status).toBe('ATTENTION');
    expect(byId.get('consent.policy.current')?.status).toBe('PASS');
  });

  it('DEFAULT-DENY: an unavailable/unknown signal (null) → ATTENTION, never a false PASS', () => {
    const checklist = computeChecklist({
      ...WELL_CONFIGURED,
      consentPolicyCurrent: null,
      mfaPrivilegedEnforced: null,
      auditTrailIntact: null,
    });
    const byId = new Map(checklist.items.map((i) => [i.id, i]));
    expect(byId.get('consent.policy.current')?.status).toBe('ATTENTION');
    expect(byId.get('mfa.privileged.enforced')?.status).toBe('ATTENTION');
    expect(byId.get('audit.trail.intact')?.status).toBe('ATTENTION');
  });

  it('a detected 009 chain break (auditTrailIntact false) → audit.trail.intact ATTENTION', () => {
    const checklist = computeChecklist({ ...WELL_CONFIGURED, auditTrailIntact: false });
    const audit = checklist.items.find((i) => i.id === 'audit.trail.intact');
    expect(audit?.status).toBe('ATTENTION');
  });

  it('each item carries an explanationKey + a remediationSection path (FR-024)', () => {
    const checklist = computeChecklist(WELL_CONFIGURED);
    for (const item of checklist.items) {
      expect(item.explanationKey).toMatch(/^compliance\./);
      expect(item.remediationSection.startsWith('/')).toBe(true);
    }
  });
});

describe('computeHealthScore — formula + bands (T043, SC-009)', () => {
  it('is deterministic (a function of the passed signals only)', () => {
    const a = computeHealthScore(WELL_CONFIGURED);
    const b = computeHealthScore(WELL_CONFIGURED);
    expect(a.score).toBe(b.score);
  });

  it('is higher for a well-configured posture than a degraded one', () => {
    const good = computeHealthScore(WELL_CONFIGURED).score;
    const degraded = computeHealthScore({
      ...WELL_CONFIGURED,
      retentionConfigured: false,
      consentPolicyCurrent: false,
      mfaPrivilegedEnforced: false,
      operationalHealthValue: 0.5,
    }).score;
    expect(good).toBeGreaterThan(degraded);
  });

  it('a fully-configured + healthy posture scores 100 / GOOD', () => {
    const result = computeHealthScore(WELL_CONFIGURED);
    expect(result.score).toBe(100);
    expect(result.band).toBe('GOOD');
  });

  it('bands GOOD ≥ 80, FAIR ≥ 50, AT_RISK below', () => {
    expect(band(80)).toBe('GOOD');
    expect(band(79)).toBe('FAIR');
    expect(band(50)).toBe('FAIR');
    expect(band(49)).toBe('AT_RISK');
  });

  it('contributors expose the weighted inputs (checklist 0.7 + operationalHealth 0.3)', () => {
    const result = computeHealthScore(WELL_CONFIGURED);
    const keys = result.contributors.map((c) => c.key);
    expect(keys).toContain('checklist');
    expect(keys).toContain('operationalHealth');
    const totalWeight = result.contributors.reduce((s, c) => s + c.weight, 0);
    expect(totalWeight).toBeCloseTo(1);
  });
});
