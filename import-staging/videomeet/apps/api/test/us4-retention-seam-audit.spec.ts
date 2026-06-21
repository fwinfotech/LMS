/**
 * T024 — US4 (SC-004, FR-009/FR-015): the AUDIT_LOG value seam through the UNCHANGED
 * AUDIT_RETENTION_PORT.policyForAuditLog(orgId). With no row the org adapter returns the
 * RETAIN default (identical to today); a DAYS value makes it return `{ retain: { until },
 * legalHold }`. The VALUE is administered now; the audit-deletion AUTOMATION is deferred.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { putRetention } from './admin-helpers.js';
import {
  AUDIT_RETENTION_PORT,
  type AuditRetentionPort,
} from '../src/audit/audit-retention.port.js';

describe('US4 — audit-log retention seam (T024, FR-009/FR-015)', () => {
  let h: Harness;
  let org: TestOrg;
  let port: AuditRetentionPort;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    port = h.app.get<AuditRetentionPort>(AUDIT_RETENTION_PORT);
  });

  afterAll(async () => {
    await h.close();
  });

  it('no row → retain:true (the RETAIN default, identical to today)', async () => {
    const policy = await port.policyForAuditLog(org.orgId);
    expect(policy.retain).toBe(true);
    expect(policy.legalHold).toBe(false);
  });

  it('set AUDIT_LOG=730 (DAYS) → the adapter returns { retain: { until }, legalHold }', async () => {
    await putRetention(h, org.orgId, org.owner.accessToken, 'AUDIT_LOG', {
      mode: 'DAYS',
      retentionDays: 730,
    });
    const policy = await port.policyForAuditLog(org.orgId);
    expect(policy.retain).not.toBe(true);
    expect(typeof policy.retain).toBe('object');
    if (policy.retain !== true) {
      expect(policy.retain.until).toBeInstanceOf(Date);
    }
  });

  it('set AUDIT_LOG back to RETAIN → retain:true again', async () => {
    await putRetention(h, org.orgId, org.owner.accessToken, 'AUDIT_LOG', { mode: 'RETAIN' });
    const policy = await port.policyForAuditLog(org.orgId);
    expect(policy.retain).toBe(true);
  });
});
