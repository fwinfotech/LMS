/**
 * T062 — cross-cutting (SC-011, FR-028): every config change is audited; no unaudited
 * path. Each owned config write emits exactly one corresponding admin.* event to the 009
 * hash-chained store in the same transaction; a forced audit-write failure rolls back the
 * config change (a change that cannot be audited is rejected). No parallel audit store.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import {
  liftLegalHold,
  placeLegalHold,
  putMeetingDefaults,
  putRetention,
  seedEndedSession,
} from './admin-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

const DEFAULTS_BODY = {
  admissionPolicy: 'WAITING_ROOM',
  recordingDefault: false,
  layoutMode: 'DEFAULT',
  chatEnabled: true,
  screenSharePolicy: 'HOST_ONLY',
  reminderOffsetsMinutes: [],
};

describe('admin audit completeness (T062, SC-011)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('each owned config write writes exactly one admin.* event (actor/old-new/target/correlation)', async () => {
    const scope = await seedEndedSession(h, org, new Date());

    await putMeetingDefaults(h, org.orgId, org.owner.accessToken, DEFAULTS_BODY);
    const defaults = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.org_defaults.updated',
    });
    expect(defaults.length).toBe(1);
    expect(defaults[0]?.actorAccountId).toBe(org.owner.accountId);
    expect(defaults[0]?.correlationId).toBeTypeOf('string');

    await putRetention(h, org.orgId, org.owner.accessToken, 'RECORDING', {
      mode: 'DAYS',
      retentionDays: 30,
    });
    const retention = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.retention.updated',
    });
    expect(retention.length).toBe(1);
    expect(retention[0]?.targetId).toBe('RECORDING');

    const placed = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: scope.mediaSessionId,
    });
    const placedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.legal_hold.placed',
      targetId: placed.body['id'] as string,
    });
    expect(placedEvents.length).toBe(1);

    await liftLegalHold(h, org.orgId, org.owner.accessToken, placed.body['id'] as string);
    const liftedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.legal_hold.lifted',
      targetId: placed.body['id'] as string,
    });
    expect(liftedEvents.length).toBe(1);
  });

  it('a forced audit-write failure rolls back the config change (atomic-emit invariant)', async () => {
    // Boot a SECOND app whose AuditRecorder throws on the org-defaults action.
    const failingHarness = await createHarness(
      [],
      [{ provide: AuditRecorder, useClass: ThrowingRecorder }],
    );
    try {
      const failOrg = await createOrgWithOwner(failingHarness);
      const before = await failingHarness.prisma.orgMeetingDefaults.count({
        where: { organizationId: failOrg.orgId },
      });
      const res = await putMeetingDefaults(
        failingHarness,
        failOrg.orgId,
        failOrg.owner.accessToken,
        DEFAULTS_BODY,
      );
      // The write fails (the audit threw inside the tx) and nothing is saved.
      expect(res.status).toBeGreaterThanOrEqual(500);
      const after = await failingHarness.prisma.orgMeetingDefaults.count({
        where: { organizationId: failOrg.orgId },
      });
      expect(after).toBe(before); // rolled back — no unaudited config change
    } finally {
      await failingHarness.close();
    }
  });
});

/** A recorder that throws on the admin org-defaults action (to force a rollback). */
class ThrowingRecorder {
  async record(event: { action: string }): Promise<void> {
    if (event.action === 'admin.org_defaults.updated') {
      throw new Error('forced audit failure');
    }
  }
}
