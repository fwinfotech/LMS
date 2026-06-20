import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@repo/database';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  seedMemberWithSession,
  type Harness,
  type TestOrg,
} from './helpers.js';

/**
 * Feature 022 — personal-data breach-notification workflow (DPDP s.8(6)). Named
 * safety-invariant integration tests (fresh org per test):
 *   IDEMPOTENT-DISPATCH, APPEND-ONLY-BREACH-NOTIFICATION, TENANT-ISOLATED-COHORT,
 *   NO-NOTIFY-BEFORE-ASSESS, AUDIT-COVERAGE-PII-FREE, RBAC-DEFAULT-DENY.
 */

let harness: Harness;
let prisma: PrismaClient;

beforeAll(async () => {
  harness = await createHarness();
  prisma = harness.prisma;
});

afterAll(async () => {
  await harness.close();
});

/** Seed a meeting + one member-attendance + one identified-guest attendance for the org. */
async function seedCohort(
  org: TestOrg,
  options: { erasedGuest?: boolean } = {},
): Promise<{
  meetingId: string;
  recordingId: string;
  accountId: string;
  guestId: string;
}> {
  const member = await addMember(harness, org, 'PARTICIPANT', {
    displayName: 'Cohort Member',
  });
  const meeting = await prisma.meeting.create({
    data: {
      organizationId: org.orgId,
      createdByAccountId: org.owner.accountId,
      hostAccountId: org.owner.accountId,
      title: 'Breach Meeting',
      type: 'INSTANT',
      status: 'ENDED',
      timezone: 'UTC',
      durationMinutes: 60,
    },
  });
  const session = await prisma.mediaSession.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      roomName: `room-${randomUUID().slice(0, 8)}`,
    },
  });
  const recording = await prisma.recording.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.id,
      meetingId: meeting.id,
      status: 'FINALIZED',
      startedByActorType: 'ACCOUNT',
      startedByAccountId: org.owner.accountId,
      correlationId: randomUUID(),
    },
  });
  const auth = await prisma.guestJoinAuthorization.create({
    data: {
      organizationId: org.orgId,
      meetingRef: meeting.id,
      createdByAccountId: org.owner.accountId,
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  const guest = await prisma.guestIdentity.create({
    data: {
      organizationId: org.orgId,
      joinAuthorizationId: auth.id,
      meetingRef: meeting.id,
      displayName: 'Cohort Guest',
      ...(options.erasedGuest === true ? { erasedAt: new Date() } : {}),
    },
  });
  // The member attended (account record); the guest attended (guest record).
  await prisma.attendanceRecord.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.id,
      meetingId: meeting.id,
      resolvedIdentityKey: `acct:${member.accountId}`,
      accountId: member.accountId,
      displayName: 'Cohort Member',
      correlationId: randomUUID(),
    },
  });
  await prisma.attendanceRecord.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.id,
      meetingId: meeting.id,
      resolvedIdentityKey: `guest:${guest.id}`,
      guestIdentityId: guest.id,
      displayName: 'Cohort Guest',
      correlationId: randomUUID(),
    },
  });
  return {
    meetingId: meeting.id,
    recordingId: recording.id,
    accountId: member.accountId,
    guestId: guest.id,
  };
}

async function fileIncident(
  org: TestOrg,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return api(harness, 'POST', `/orgs/${org.orgId}/breach-incidents`, {
    token: org.owner.accessToken,
    body,
  });
}

describe('Feature 022 — breach notification', () => {
  it('happy path: create → assess → notify → close (lifecycle + cohort counts)', async () => {
    const org = await createOrgWithOwner(harness);
    const cohort = await seedCohort(org);

    const created = await fileIncident(org, {
      description: 'Unauthorized export of session metadata',
      discoveredAt: new Date().toISOString(),
      severity: 'HIGH',
      affectedDataClasses: ['contact', 'attendance'],
      affectedMeetingIds: [cohort.meetingId],
    });
    expect(created.status).toBe(201);
    expect(created.body['status']).toBe('OPEN');
    expect(created.body['reference']).toMatch(/^BR-\d{4}-\d{4}$/);
    const id = created.body['id'] as string;

    const assessed = await api(
      harness,
      'POST',
      `/orgs/${org.orgId}/breach-incidents/${id}/assess`,
      { token: org.owner.accessToken },
    );
    expect(assessed.status).toBe(200);
    expect(assessed.body['status']).toBe('ASSESSED');
    expect(assessed.body['cohortAccountCount']).toBe(1);
    expect(assessed.body['cohortGuestCount']).toBe(1);

    const notified = await api(
      harness,
      'POST',
      `/orgs/${org.orgId}/breach-incidents/${id}/notify`,
      { token: org.owner.accessToken },
    );
    expect(notified.status).toBe(200);
    expect(notified.body['status']).toBe('NOTIFIED');
    expect(notified.body['boardNotifiedAt']).not.toBeNull();
    expect(notified.body['principalsNotifiedAt']).not.toBeNull();
    // One Board + one account + one guest = 3 evidence rows.
    const ledger = notified.body['notifications'] as Array<{
      audience: string;
      recipientKind: string;
      status: string;
    }>;
    expect(ledger).toHaveLength(3);
    expect(ledger.filter((n) => n.audience === 'BOARD')).toHaveLength(1);
    expect(ledger.filter((n) => n.audience === 'PRINCIPAL')).toHaveLength(2);
    expect(ledger.every((n) => n.status === 'RECORDED')).toBe(true);

    const closed = await api(
      harness,
      'POST',
      `/orgs/${org.orgId}/breach-incidents/${id}/close`,
      { token: org.owner.accessToken },
    );
    expect(closed.status).toBe(200);
    expect(closed.body['status']).toBe('CLOSED');
    expect(closed.body['closedAt']).not.toBeNull();
  });

  it('IDEMPOTENT-DISPATCH: notify twice → one NotificationLog + one BreachNotification per recipient; second pass DEDUPED', async () => {
    const org = await createOrgWithOwner(harness);
    const cohort = await seedCohort(org);
    const created = await fileIncident(org, {
      description: 'Re-fire test',
      discoveredAt: new Date().toISOString(),
      affectedMeetingIds: [cohort.meetingId],
    });
    const id = created.body['id'] as string;
    await api(harness, 'POST', `/orgs/${org.orgId}/breach-incidents/${id}/assess`, {
      token: org.owner.accessToken,
    });

    await api(harness, 'POST', `/orgs/${org.orgId}/breach-incidents/${id}/notify`, {
      token: org.owner.accessToken,
    });
    // Second notify — a retry / double-click.
    const second = await api(
      harness,
      'POST',
      `/orgs/${org.orgId}/breach-incidents/${id}/notify`,
      { token: org.owner.accessToken },
    );
    expect(second.status).toBe(200);

    // Exactly one BreachNotification per recipient (3), no duplicate ledger rows.
    const rows = await prisma.breachNotification.findMany({
      where: { organizationId: org.orgId, incidentId: id },
    });
    expect(rows).toHaveLength(3);

    // Exactly one NotificationLog per recipient (3) — the 016 dedupe held.
    const logs = await prisma.notificationLog.findMany({
      where: {
        organizationId: org.orgId,
        sourceRef: { startsWith: `breach:${id}:` },
        kind: { in: ['BREACH_BOARD_NOTICE', 'BREACH_PRINCIPAL_NOTICE'] },
      },
    });
    expect(logs).toHaveLength(3);

    // The second board audit event records all-deduped (recordedCount 0, dedupedCount 1).
    const boardEvents = await findAuditEvents(harness, {
      organizationId: org.orgId,
      action: 'breach.board_notified',
      targetId: id,
    });
    expect(boardEvents.length).toBeGreaterThanOrEqual(2);
    const latestBoard = boardEvents[0];
    expect(
      (latestBoard?.newValue as Record<string, unknown>)['dedupedCount'],
    ).toBe(1);
    expect(
      (latestBoard?.newValue as Record<string, unknown>)['recordedCount'],
    ).toBe(0);
  });

  it('APPEND-ONLY-BREACH-NOTIFICATION: raw UPDATE/DELETE on breach_notification is refused; breach_incident UPDATE succeeds', async () => {
    const org = await createOrgWithOwner(harness);
    const cohort = await seedCohort(org);
    const created = await fileIncident(org, {
      description: 'Append-only test',
      discoveredAt: new Date().toISOString(),
      affectedMeetingIds: [cohort.meetingId],
    });
    const id = created.body['id'] as string;
    await api(harness, 'POST', `/orgs/${org.orgId}/breach-incidents/${id}/assess`, {
      token: org.owner.accessToken,
    });
    await api(harness, 'POST', `/orgs/${org.orgId}/breach-incidents/${id}/notify`, {
      token: org.owner.accessToken,
    });

    const row = await prisma.breachNotification.findFirst({
      where: { organizationId: org.orgId, incidentId: id },
    });
    if (row === null) throw new Error('expected a breach_notification evidence row');

    // The DB trigger refuses any UPDATE to the evidence ledger.
    await expect(
      prisma.breachNotification.update({
        where: { id: row.id },
        data: { status: 'DEDUPED' },
      }),
    ).rejects.toThrow();
    // …and any DELETE.
    await expect(
      prisma.breachNotification.delete({ where: { id: row.id } }),
    ).rejects.toThrow();

    // The incident itself is mutable by design — an UPDATE succeeds.
    const updated = await prisma.breachIncident.update({
      where: { id },
      data: { severity: 'CRITICAL' },
    });
    expect(updated.severity).toBe('CRITICAL');
  });

  it('TENANT-ISOLATED-COHORT: org B attendance never appears in org A cohort; a foreign id → 404', async () => {
    const orgA = await createOrgWithOwner(harness);
    const orgB = await createOrgWithOwner(harness);
    const cohortA = await seedCohort(orgA);
    // Org B has its OWN cohort under its OWN meeting — must never leak into A.
    await seedCohort(orgB);

    const created = await fileIncident(orgA, {
      description: 'Isolation test',
      discoveredAt: new Date().toISOString(),
      // Reference A's meeting only; B's data must be invisible regardless.
      affectedMeetingIds: [cohortA.meetingId],
    });
    const id = created.body['id'] as string;
    const assessed = await api(
      harness,
      'POST',
      `/orgs/${orgA.orgId}/breach-incidents/${id}/assess`,
      { token: orgA.owner.accessToken },
    );
    // Only A's single account + single guest — B's cohort is invisible.
    expect(assessed.body['cohortAccountCount']).toBe(1);
    expect(assessed.body['cohortGuestCount']).toBe(1);

    // Org B cannot read org A's incident — a foreign id is 404 (indistinguishable).
    const foreign = await api(
      harness,
      'GET',
      `/orgs/${orgB.orgId}/breach-incidents/${id}`,
      { token: orgB.owner.accessToken },
    );
    expect(foreign.status).toBe(404);
    expect(foreign.body['code']).toBe('BREACH_INCIDENT_NOT_FOUND');
  });

  it('TENANT-ISOLATED-COHORT (erased guest): an erased guest is excluded from the cohort (never re-contacted)', async () => {
    const org = await createOrgWithOwner(harness);
    const cohort = await seedCohort(org, { erasedGuest: true });
    const created = await fileIncident(org, {
      description: 'Erased-guest exclusion',
      discoveredAt: new Date().toISOString(),
      affectedMeetingIds: [cohort.meetingId],
    });
    const id = created.body['id'] as string;
    const assessed = await api(
      harness,
      'POST',
      `/orgs/${org.orgId}/breach-incidents/${id}/assess`,
      { token: org.owner.accessToken },
    );
    expect(assessed.body['cohortAccountCount']).toBe(1);
    // The erased guest is excluded — only the account remains.
    expect(assessed.body['cohortGuestCount']).toBe(0);

    await api(harness, 'POST', `/orgs/${org.orgId}/breach-incidents/${id}/notify`, {
      token: org.owner.accessToken,
    });
    // No GUEST ledger row exists for the erased principal.
    const guestRows = await prisma.breachNotification.findMany({
      where: { organizationId: org.orgId, incidentId: id, recipientKind: 'GUEST' },
    });
    expect(guestRows).toHaveLength(0);
  });

  it('NO-NOTIFY-BEFORE-ASSESS: notify on an OPEN incident is refused; nothing dispatched', async () => {
    const org = await createOrgWithOwner(harness);
    const cohort = await seedCohort(org);
    const created = await fileIncident(org, {
      description: 'Premature notify',
      discoveredAt: new Date().toISOString(),
      affectedMeetingIds: [cohort.meetingId],
    });
    const id = created.body['id'] as string;

    const notify = await api(
      harness,
      'POST',
      `/orgs/${org.orgId}/breach-incidents/${id}/notify`,
      { token: org.owner.accessToken },
    );
    expect(notify.status).toBe(409);
    expect(notify.body['code']).toBe('BREACH_NOT_ASSESSED');

    // NOTHING dispatched — no ledger rows, incident still OPEN.
    const rows = await prisma.breachNotification.findMany({
      where: { organizationId: org.orgId, incidentId: id },
    });
    expect(rows).toHaveLength(0);
    const incident = await prisma.breachIncident.findUnique({ where: { id } });
    expect(incident?.status).toBe('OPEN');
  });

  it('AUDIT-COVERAGE-PII-FREE: all five breach.* events recorded, PII-free', async () => {
    const org = await createOrgWithOwner(harness);
    const cohort = await seedCohort(org);
    const description = 'Confidential breach narrative SECRET-XYZ';
    const created = await fileIncident(org, {
      description,
      discoveredAt: new Date().toISOString(),
      affectedDataClasses: ['health'],
      affectedMeetingIds: [cohort.meetingId],
    });
    const id = created.body['id'] as string;
    await api(harness, 'POST', `/orgs/${org.orgId}/breach-incidents/${id}/assess`, {
      token: org.owner.accessToken,
    });
    await api(harness, 'POST', `/orgs/${org.orgId}/breach-incidents/${id}/notify`, {
      token: org.owner.accessToken,
    });
    await api(harness, 'POST', `/orgs/${org.orgId}/breach-incidents/${id}/close`, {
      token: org.owner.accessToken,
    });

    const events = await findAuditEvents(harness, {
      organizationId: org.orgId,
      targetId: id,
    });
    const actions = new Set(events.map((e) => e.action));
    for (const action of [
      'breach.incident_opened',
      'breach.assessed',
      'breach.board_notified',
      'breach.principals_notified',
      'breach.incident_closed',
    ]) {
      expect(actions.has(action)).toBe(true);
    }

    // PII-FREE: the description body / member email / guest name appear in NO payload.
    const serialized = JSON.stringify(events.map((e) => e.newValue));
    expect(serialized).not.toContain('SECRET-XYZ');
    expect(serialized).not.toContain('Cohort Guest');
    expect(serialized).not.toContain('Cohort Member');
    expect(serialized).not.toContain('@notices.invalid');
    expect(serialized).not.toContain(cohort.guestId);
  });

  it('RBAC-DEFAULT-DENY: PARTICIPANT 403 everywhere; AUDITOR 200 on GET, 403 on manage', async () => {
    const org = await createOrgWithOwner(harness);
    const cohort = await seedCohort(org);
    const created = await fileIncident(org, {
      description: 'RBAC test',
      discoveredAt: new Date().toISOString(),
      affectedMeetingIds: [cohort.meetingId],
    });
    const id = created.body['id'] as string;

    const participant = await seedMemberWithSession(harness, org.orgId, 'PARTICIPANT');
    const auditor = await seedMemberWithSession(harness, org.orgId, 'AUDITOR');

    // PARTICIPANT — denied on both read and manage (default-deny).
    const pList = await api(harness, 'GET', `/orgs/${org.orgId}/breach-incidents`, {
      token: participant.accessToken,
    });
    expect(pList.status).toBe(403);
    const pCreate = await fileIncidentAs(org, participant);
    expect(pCreate.status).toBe(403);

    // AUDITOR — 200 on the register + the single get (read-only).
    const aList = await api(harness, 'GET', `/orgs/${org.orgId}/breach-incidents`, {
      token: auditor.accessToken,
    });
    expect(aList.status).toBe(200);
    const aGet = await api(
      harness,
      'GET',
      `/orgs/${org.orgId}/breach-incidents/${id}`,
      { token: auditor.accessToken },
    );
    expect(aGet.status).toBe(200);

    // AUDITOR — 403 on every manage route (read-only invariant).
    const aCreate = await fileIncidentAs(org, auditor);
    expect(aCreate.status).toBe(403);
    const aAssess = await api(
      harness,
      'POST',
      `/orgs/${org.orgId}/breach-incidents/${id}/assess`,
      { token: auditor.accessToken },
    );
    expect(aAssess.status).toBe(403);
    const aNotify = await api(
      harness,
      'POST',
      `/orgs/${org.orgId}/breach-incidents/${id}/notify`,
      { token: auditor.accessToken },
    );
    expect(aNotify.status).toBe(403);
    const aClose = await api(
      harness,
      'POST',
      `/orgs/${org.orgId}/breach-incidents/${id}/close`,
      { token: auditor.accessToken },
    );
    expect(aClose.status).toBe(403);
  });
});

/** File an incident as an arbitrary seeded member (for RBAC denial checks). */
async function fileIncidentAs(
  org: TestOrg,
  member: { accessToken: string },
): Promise<{ status: number; body: Record<string, unknown> }> {
  return api(harness, 'POST', `/orgs/${org.orgId}/breach-incidents`, {
    token: member.accessToken,
    body: {
      description: 'should be denied',
      discoveredAt: new Date().toISOString(),
    },
  });
}
