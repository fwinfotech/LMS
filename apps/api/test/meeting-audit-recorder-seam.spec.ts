/**
 * T092 — deferred-dependency seam (Article XIV exception, plan "Deferred
 * dependencies"). Asserts meeting events flow through the existing
 * AuditRecorder into the 009-shaped AuditEvent table (append-only by
 * convention). When feature 009 lands it hardens storage WITHOUT changing
 * this port; the closure test there proves meeting events flow through the
 * hardened store. This documents + tests the closure point now.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { createMeeting } from './meetings-helpers.js';

describe('Meeting audit-recorder seam (T092)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a meeting event is written to the AuditEvent table via the shared recorder', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Seam',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    // The row exists in the same AuditEvent table feature 009 will harden,
    // with the 009-shaped columns (actorType/action/target/correlationId).
    const row = await h.prisma.auditEvent.findFirst({
      where: { action: 'meeting.created', targetId: meeting.id },
    });
    expect(row).not.toBeNull();
    expect(row?.actorType).toBe('ACCOUNT');
    expect(row?.organizationId).toBe(org.orgId);
    expect(row?.targetType).toBe('Meeting');
    expect(typeof row?.correlationId).toBe('string');
    expect(row?.createdAt).toBeInstanceOf(Date);
  });
});
