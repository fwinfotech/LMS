/**
 * T095 — SC-015: the retention seam's safe default takes NO premature deletion (attendance/
 * certificates are evidence) and records any retention action; the value/legal-hold admin is
 * not built here (it is feature 014's).
 */
import { describe, expect, it } from 'vitest';

import { NoPrematureDeletionRetentionAdapter } from '../src/attendance/attendance-retention.port.js';

describe('attendance retention default (T095, SC-015)', () => {
  it('the safe default never sets a due time (evidence is never prematurely deleted)', async () => {
    const adapter = new NoPrematureDeletionRetentionAdapter();
    const decision = await adapter.policyFor({ organizationId: 'o1', meetingId: 'm1' });
    expect(decision.retainUntil).toBeNull(); // never due
    expect(decision.legalHold).toBe(false);
  });
});
