/**
 * Feature 031 — tele-therapy crisis safety: CRITICAL PATH invariants (spec FR-002..FR-007). The
 * crisis-readiness gate over a booted Nest app with the REAL CrisisReadinessGateAdapter (media
 * CRISIS-SAFETY gate) wired in, plus the @Public capture/escalate surface + the @OrgScoped admin
 * register. The gate reads the SAME MeetingRequiredStep state the host checklist reads.
 *
 * Invariants proven (named LOUDLY):
 *  - CRISIS-SAFETY-GATES-PARTICIPANT: a THERAPY meeting (LOCATION + EMERGENCY_CONTACT steps)
 *    refuses a participant media credential (403 CRISIS_SAFETY_REQUIRED + crisis.readiness_blocked)
 *    until BOTH are captured; after both, the retry mints (FR-003).
 *  - HOST-NEVER-GATED: the clinician host mints even with the safety steps unsatisfied (FR-003).
 *  - NON-THERAPY-NEVER-GATED: a meeting WITHOUT the safety steps mints normally — backward-compat,
 *    the media suite stays green (FR-003).
 *  - CRISIS-EVENT-APPEND-ONLY: a recorded CrisisEvent refuses UPDATE and DELETE at the DB (FR-004).
 *  - TENANT-ISOLATION: org B cannot read org A's crisis register (empty) (FR-006).
 *  - DEFAULT-DENY-ESCALATE: a participant/guest token cannot escalate (403) (FR-005).
 *  - IDEMPOTENT-CAPTURE + IDEMPOTENT-ESCALATE: a second capture upserts (no dup row); a second
 *    escalate with the same idempotencyKey returns the same row (no dup) (FR-002/FR-004).
 *  - AUDIT-PII-FREE: no location text / phone / name / note appears in ANY crisis.* audit payload
 *    (FR-007).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { createWaitingRoomMeeting, hostSession } from './lobby-helpers.js';
import { admittedParticipant, mintMediaToken } from './media-helpers.js';
import type { CreatedMeeting } from './meetings-helpers.js';

const LOCATION_TEXT = '742 Evergreen Terrace, Springfield — apartment 3B';
const CONTACT_NAME = 'Marge Bouvier';
const CONTACT_PHONE = '+1-555-0142';
const NOTE = 'Client disclosed active intent; safety plan initiated; spouse notified.';

/**
 * A THERAPY-template-shaped meeting that REQUIRES crisis safety: an OPEN-policy meeting carrying
 * the LOCATION + EMERGENCY_CONTACT required steps (the createIdentityGatedMeeting precedent — the
 * required-step rows are the 011 enforcement state, materialized PENDING).
 */
async function createCrisisGatedMeeting(
  h: Harness,
  org: TestOrg,
  ownerToken: string,
): Promise<CreatedMeeting> {
  const meeting = await createWaitingRoomMeeting(h, org, ownerToken, {
    admissionPolicy: 'OPEN',
  });
  for (const stepType of ['LOCATION', 'EMERGENCY_CONTACT'] as const) {
    await h.prisma.meetingRequiredStep.create({
      data: {
        organizationId: org.orgId,
        meetingId: meeting.id,
        stepType,
        status: 'PENDING',
        correlationId: 'crisis-seed',
      },
    });
  }
  return meeting;
}

/** Admit a participant (OPEN auto-admit) → the guest_session token. */
async function admittedCrisisParticipant(
  h: Harness,
  meeting: CreatedMeeting,
  displayName = 'Therapy Client',
): Promise<string> {
  const { participantSession, beginArrival } = await import('./lobby-helpers.js');
  const sessionToken = await participantSession(h, meeting, displayName);
  const arrival = await beginArrival(h, sessionToken);
  if (arrival.status !== 201) {
    throw new Error(`begin arrival failed: ${arrival.status} ${JSON.stringify(arrival.body)}`);
  }
  return sessionToken;
}

function captureLocation(h: Harness, meetingId: string, sessionToken: string) {
  return api(h, 'POST', `/session/${meetingId}/crisis/location`, {
    body: { sessionToken, physicalLocationText: LOCATION_TEXT },
  });
}

function captureEmergencyContact(h: Harness, meetingId: string, sessionToken: string) {
  return api(h, 'POST', `/session/${meetingId}/crisis/emergency-contact`, {
    body: {
      sessionToken,
      emergencyContactName: CONTACT_NAME,
      emergencyContactPhone: CONTACT_PHONE,
      emergencyContactRelationship: 'Parent',
    },
  });
}

function escalate(
  h: Harness,
  meetingId: string,
  sessionToken: string,
  extra: Record<string, unknown> = {},
) {
  return api(h, 'POST', `/session/${meetingId}/crisis/escalate`, {
    body: {
      sessionToken,
      escalationKind: 'DUTY_TO_WARN',
      severity: 'HIGH',
      note: NOTE,
      ...extra,
    },
  });
}

describe('Feature 031 — tele-therapy crisis safety', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('CRISIS-SAFETY-GATES-PARTICIPANT: mint is BLOCKED (403 CRISIS_SAFETY_REQUIRED) until BOTH captured, then mints', async () => {
    const meeting = await createCrisisGatedMeeting(h, org, org.owner.accessToken);
    const sessionToken = await admittedCrisisParticipant(h, meeting);

    // Blocked before any capture (default-deny — no media session).
    const denied = await mintMediaToken(h, sessionToken);
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('CRISIS_SAFETY_REQUIRED');
    expect(
      await h.prisma.mediaSession.findFirst({ where: { meetingId: meeting.id } }),
    ).toBeNull();

    // crisis.readiness_blocked recorded (PII-free).
    const blocked = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'crisis.readiness_blocked',
      targetId: meeting.id,
    });
    expect(blocked.length).toBeGreaterThan(0);

    // Capture LOCATION only — STILL blocked (EMERGENCY_CONTACT outstanding).
    const loc = await captureLocation(h, meeting.id, sessionToken);
    expect(loc.status).toBe(200);
    expect(loc.body['hasLocation']).toBe(true);
    expect(loc.body['allSatisfied']).toBe(false);
    const stillDenied = await mintMediaToken(h, sessionToken);
    expect(stillDenied.status).toBe(403);
    expect(stillDenied.body['code']).toBe('CRISIS_SAFETY_REQUIRED');

    // Capture EMERGENCY_CONTACT — now both satisfied.
    const contact = await captureEmergencyContact(h, meeting.id, sessionToken);
    expect(contact.status).toBe(200);
    expect(contact.body['hasEmergencyContact']).toBe(true);
    expect(contact.body['allSatisfied']).toBe(true);

    // The retry now mints (the gate lifts once both steps are SATISFIED).
    const minted = await mintMediaToken(h, sessionToken);
    expect(minted.status).toBe(201);
    expect(typeof minted.body['mediaToken']).toBe('string');

    // Both required steps are SATISFIED (the host checklist + the gate AGREE).
    const steps = await h.prisma.meetingRequiredStep.findMany({
      where: { meetingId: meeting.id, stepType: { in: ['LOCATION', 'EMERGENCY_CONTACT'] } },
    });
    expect(steps.every((s) => s.status === 'SATISFIED')).toBe(true);
  });

  it('HOST-NEVER-GATED: the clinician host mints even with the safety steps unsatisfied', async () => {
    const meeting = await createCrisisGatedMeeting(h, org, org.owner.accessToken);
    const hostToken = await hostSession(h, meeting);
    const { beginArrival } = await import('./lobby-helpers.js');
    await beginArrival(h, hostToken);

    // No safety capture at all — the HOST is still admitted to the media plane (must triage).
    const minted = await mintMediaToken(h, hostToken);
    expect(minted.status).toBe(201);
    expect(typeof minted.body['mediaToken']).toBe('string');
  });

  it('NON-THERAPY-NEVER-GATED: a meeting WITHOUT the safety steps mints normally (backward-compat)', async () => {
    const { sessionToken } = await admittedParticipant(h, org, org.owner.accessToken);
    const minted = await mintMediaToken(h, sessionToken);
    expect(minted.status).toBe(201);
    expect(typeof minted.body['mediaToken']).toBe('string');
  });

  it('CRISIS-EVENT-APPEND-ONLY: a recorded CrisisEvent refuses UPDATE and DELETE at the DB', async () => {
    const meeting = await createCrisisGatedMeeting(h, org, org.owner.accessToken);
    const hostToken = await hostSession(h, meeting);

    const res = await escalate(h, meeting.id, hostToken);
    expect(res.status).toBe(201);
    const id = res.body['crisisEventId'] as string;

    await expect(
      h.prisma.crisisEvent.update({ where: { id }, data: { severity: 'LOW' } }),
    ).rejects.toThrow();
    await expect(
      h.prisma.crisisEvent.delete({ where: { id } }),
    ).rejects.toThrow();

    // The row is unchanged (append-only).
    const row = await h.prisma.crisisEvent.findUniqueOrThrow({ where: { id } });
    expect(row.severity).toBe('HIGH');
  });

  it('DEFAULT-DENY-ESCALATE: a participant/guest token cannot escalate (403)', async () => {
    const meeting = await createCrisisGatedMeeting(h, org, org.owner.accessToken);
    const guestToken = await admittedCrisisParticipant(h, meeting, 'Not A Clinician');

    const res = await escalate(h, meeting.id, guestToken);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');

    // No CrisisEvent was written for this meeting.
    expect(
      await h.prisma.crisisEvent.findFirst({ where: { meetingId: meeting.id } }),
    ).toBeNull();
  });

  it('IDEMPOTENT-CAPTURE: a second location capture upserts the SAME row (no dup)', async () => {
    const meeting = await createCrisisGatedMeeting(h, org, org.owner.accessToken);
    const sessionToken = await admittedCrisisParticipant(h, meeting, 'Idempotent Client');

    const first = await captureLocation(h, meeting.id, sessionToken);
    const second = await captureLocation(h, meeting.id, sessionToken);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body['safetyContextId']).toBe(first.body['safetyContextId']); // SAME row.

    const rows = await h.prisma.patientSafetyContext.findMany({
      where: { meetingId: meeting.id, subjectKey: { startsWith: 'guest:' } },
    });
    expect(rows.length).toBe(1); // exactly one context row (the @@unique).
  });

  it('IDEMPOTENT-ESCALATE: a second escalate with the same idempotencyKey returns the SAME row (no dup)', async () => {
    const meeting = await createCrisisGatedMeeting(h, org, org.owner.accessToken);
    const hostToken = await hostSession(h, meeting);

    const key = `crisis-dedup-${meeting.id}`;
    const first = await escalate(h, meeting.id, hostToken, { idempotencyKey: key });
    const second = await escalate(h, meeting.id, hostToken, { idempotencyKey: key });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body['crisisEventId']).toBe(first.body['crisisEventId']); // SAME row.

    const rows = await h.prisma.crisisEvent.findMany({
      where: { meetingId: meeting.id, idempotencyKey: key },
    });
    expect(rows.length).toBe(1); // exactly one event (the @@unique double-tap guard).
  });

  it('TENANT-ISOLATION: org B cannot read org A\'s crisis register (empty)', async () => {
    const orgB = await createOrgWithOwner(h);
    const meeting = await createCrisisGatedMeeting(h, org, org.owner.accessToken);
    const hostToken = await hostSession(h, meeting);
    await escalate(h, meeting.id, hostToken);

    // Org A's owner SEES the event in org A's register.
    const ownView = await api(h, 'GET', `/orgs/${org.orgId}/crisis-events`, {
      token: org.owner.accessToken,
    });
    expect(ownView.status).toBe(200);
    expect((ownView.body['events'] as unknown[]).length).toBeGreaterThan(0);

    // Org B's owner reading org A's register (a foreign :orgId) is denied/empty (never cross-tenant).
    const foreign = await api(h, 'GET', `/orgs/${org.orgId}/crisis-events`, {
      token: orgB.owner.accessToken,
    });
    expect([403, 404]).toContain(foreign.status);

    // Org B's OWN register does not contain org A's event.
    const bOwn = await api(h, 'GET', `/orgs/${orgB.orgId}/crisis-events`, {
      token: orgB.owner.accessToken,
    });
    expect(bOwn.status).toBe(200);
    expect((bOwn.body['events'] as unknown[]).length).toBe(0);
  });

  it('AUDIT-PII-FREE: no location text / phone / name / note appears in ANY crisis.* audit payload', async () => {
    const meeting = await createCrisisGatedMeeting(h, org, org.owner.accessToken);
    const sessionToken = await admittedCrisisParticipant(h, meeting, 'PII Client');
    await captureLocation(h, meeting.id, sessionToken);
    await captureEmergencyContact(h, meeting.id, sessionToken);

    const hostToken = await hostSession(h, meeting);
    await escalate(h, meeting.id, hostToken);

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: {
        in: [
          'crisis.location_captured',
          'crisis.emergency_contact_captured',
          'crisis.readiness_blocked',
          'crisis.escalated',
        ],
      },
    });
    expect(events.length).toBeGreaterThan(0);
    const haystack = JSON.stringify(events);
    expect(haystack).not.toContain(LOCATION_TEXT);
    expect(haystack).not.toContain(CONTACT_PHONE);
    expect(haystack).not.toContain(CONTACT_NAME);
    expect(haystack).not.toContain(NOTE);
  });
});
