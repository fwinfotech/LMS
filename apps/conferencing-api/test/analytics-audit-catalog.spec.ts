import { ANALYTICS_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

/**
 * T013 — analytics audit-catalog spec (SC-008). analytics.exported + analytics.action_denied are
 * in KNOWN_ACTIONS and emitting either through the live AuditRecorder succeeds (no "Unknown audit
 * action") and is hash-chained (the attendance-audit-catalog precedent).
 */
describe('analytics audit catalog (feature 018)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('declares exactly the two analytics actions', () => {
    expect([...ANALYTICS_ACTIONS]).toEqual(['analytics.exported', 'analytics.action_denied']);
  });

  it('emits analytics.exported through the live recorder (hash-chained, no Unknown action)', async () => {
    const recorder = h.app.get(AuditRecorder);
    await expect(
      recorder.record({
        organizationId: org.orgId,
        actorType: 'ACCOUNT',
        actorAccountId: org.owner.accountId,
        action: 'analytics.exported',
        targetType: 'Organization',
        targetId: org.orgId,
        newValue: { reportKind: 'USAGE', format: 'CSV', rowCount: 3 },
        correlationId: 'cid-export',
      }),
    ).resolves.toBeUndefined();

    const event = await h.prisma.auditEvent.findFirst({
      where: { organizationId: org.orgId, action: 'analytics.exported' },
      orderBy: { createdAt: 'desc' },
    });
    expect(event).not.toBeNull();
    expect(event?.hash).toBeTruthy();
    expect(event?.prevHash).toBeTruthy();
  });

  it('emits analytics.action_denied through the live recorder', async () => {
    const recorder = h.app.get(AuditRecorder);
    await expect(
      recorder.record({
        organizationId: org.orgId,
        actorType: 'ACCOUNT',
        actorAccountId: org.owner.accountId,
        action: 'analytics.action_denied',
        targetType: 'Organization',
        targetId: org.orgId,
        newValue: { surface: 'usage', reason: 'host_own_scope_only' },
        correlationId: 'cid-denied',
      }),
    ).resolves.toBeUndefined();
  });
});
