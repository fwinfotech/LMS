/**
 * T028 — the safe-default JOIN consent-gate adapter (proving the no-op path is correct
 * INDEPENDENTLY of 012, so 004 is correct before the repoint). AllowAllJoinConsentGateAdapter
 * always returns ALLOWED, [].
 */
import { describe, expect, it } from 'vitest';

import { AllowAllJoinConsentGateAdapter } from '../src/media/join-consent-gate.port.js';

describe('AllowAllJoinConsentGateAdapter (T028, safe default)', () => {
  it('always returns ALLOWED with no required version ids', async () => {
    const adapter = new AllowAllJoinConsentGateAdapter();
    const decision = await adapter.evaluateForJoin({
      meetingId: 'm1',
      occurrenceId: null,
      resolvedIdentityKey: 'guest:g1',
      isHostToken: false,
    });
    expect(decision.outcome).toBe('ALLOWED');
    expect(decision.requiredPolicyVersionIds).toEqual([]);
  });

  it('returns ALLOWED for a host token too', async () => {
    const adapter = new AllowAllJoinConsentGateAdapter();
    const decision = await adapter.evaluateForJoin({
      meetingId: 'm1',
      occurrenceId: 'o1',
      resolvedIdentityKey: 'acct:a1',
      isHostToken: true,
    });
    expect(decision.outcome).toBe('ALLOWED');
  });
});
