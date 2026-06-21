import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { BillingNotificationAdapter } from '../src/notifications/adapters/billing-notification.adapter.js';
import { CertificateNotificationAdapter } from '../src/notifications/adapters/certificate-notification.adapter.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { seedMeeting } from './notifications-helpers.js';

/**
 * T060 — US7 certificate-ready + billing delivery (AC1..AC4). Each is deduped, in
 * locale, with NO card/financial-sensitive data; notable sends are audited.
 */
describe('US7 certificate + billing delivery (T060)', () => {
  let h: Harness;
  let org: TestOrg;
  let certAdapter: CertificateNotificationAdapter;
  let billingAdapter: BillingNotificationAdapter;

  beforeAll(async () => {
    h = await createHarness();
    certAdapter = h.app.get(CertificateNotificationAdapter);
    billingAdapter = h.app.get(BillingNotificationAdapter);
  });
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    h.mailbox.clear();
    org = await createOrgWithOwner(h);
  });

  it('AC1: certificate-ready → one CERTIFICATE_READY with the cert URL, deduped', async () => {
    const m = await seedMeeting(h, org);
    const intent = {
      organizationId: org.orgId,
      certificateId: 'cert-1',
      sessionId: m.mediaSessionId,
      meetingId: m.meetingId,
      subjectAccountId: org.owner.accountId,
      correlationId: 'cid-cert',
    };
    await certAdapter.certificateReady(intent);
    await certAdapter.certificateReady(intent); // re-fired → no dup
    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'CERTIFICATE_READY' },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.renderedBody).toContain('/certificates/cert-1');
  });

  it('AC2/AC3: each billing kind → one notice per (org, event), no financial data', async () => {
    await billingAdapter.notify({
      organizationId: org.orgId,
      kind: 'payment_failed',
      correlationId: 'cid-bill',
    });
    await billingAdapter.notify({
      organizationId: org.orgId,
      kind: 'payment_failed',
      correlationId: 'cid-bill-2',
    });
    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'BILLING_PAYMENT_FAILED' },
    });
    expect(rows).toHaveLength(1); // deduped per (org, billing event)
    // No card/financial-sensitive data anywhere in the row.
    const serialized = JSON.stringify(rows[0]);
    expect(serialized).not.toMatch(/\b\d{12,19}\b/); // no card-like number
  });

  it('AC4: billing/cert sends are notable → audited', async () => {
    await billingAdapter.notify({
      organizationId: org.orgId,
      kind: 'trial_lapsed',
      correlationId: 'cid',
    });
    const audit = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, action: 'notification.sent' },
    });
    expect(audit.length).toBeGreaterThanOrEqual(1);
  });
});
