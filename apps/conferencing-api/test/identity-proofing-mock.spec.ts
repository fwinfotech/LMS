/**
 * Feature 029 — the IdentityProofingPort mock is DETERMINISTIC (FR-004): the reserved
 * MOCK_REJECT challenge → REJECTED; any other / null challenge → VERIFIED. NO live IDV call, NO
 * PII leaves the process — the test suite relies on this determinism for the REJECTED branch.
 */
import { describe, expect, it } from 'vitest';

import {
  MOCK_REJECT_CHALLENGE,
  MockIdentityProofingAdapter,
} from '../src/verified-identity/identity-proofing.port.js';

describe('MockIdentityProofingAdapter — deterministic (feature 029, FR-004)', () => {
  const adapter = new MockIdentityProofingAdapter();
  const base = {
    organizationId: 'org-1',
    meetingId: 'meeting-1',
    subjectType: 'GUEST' as const,
    subjectKey: 'guest:g1',
    correlationId: 'corr-1',
  };

  it('a null challenge VERIFIES (MOCK_AUTO)', async () => {
    const result = await adapter.proof({ ...base, challenge: null });
    expect(result.verified).toBe(true);
    expect(result.method).toBe('MOCK_AUTO');
    expect(result.rejectedReason).toBeNull();
  });

  it('an arbitrary challenge VERIFIES (deterministic)', async () => {
    const result = await adapter.proof({ ...base, challenge: 'PASSPORT_SCAN_STEP' });
    expect(result.verified).toBe(true);
    expect(result.method).toBe('MOCK_AUTO');
  });

  it('the reserved MOCK_REJECT challenge REJECTS (deterministic)', async () => {
    const result = await adapter.proof({ ...base, challenge: MOCK_REJECT_CHALLENGE });
    expect(result.verified).toBe(false);
    expect(result.method).toBe('MOCK_REJECT');
    expect(result.rejectedReason).toBe('MOCK_REJECT');
  });

  it('is stable across repeated calls (no randomness)', async () => {
    const a = await adapter.proof({ ...base, challenge: null });
    const b = await adapter.proof({ ...base, challenge: null });
    expect(a).toEqual(b);
  });
});
