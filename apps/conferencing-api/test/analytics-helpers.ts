import { randomUUID } from 'node:crypto';

import { AnalyticsRefreshSweeper } from '../src/analytics/analytics-refresh.sweeper.js';
import { api, type Harness, type TestOrg } from './helpers.js';

/**
 * Feature 018 analytics test helpers (the attendance-helpers / admin-helpers precedent). REST
 * wrappers for the read/export surfaces + direct-seed helpers across the source signals
 * (002/003/004/008/013/015) + a runRefresh() wrapper that invokes the sweeper directly
 * (server-decided; the sweep is disabled under NODE_ENV=test).
 */

// --- REST wrappers -----------------------------------------------------------

export async function getUsage(h: Harness, orgId: string, token: string, query = '') {
  return api(h, 'GET', `/orgs/${orgId}/analytics/usage${query}`, { token });
}

export async function getPractitioner(h: Harness, orgId: string, token: string, query = '') {
  return api(h, 'GET', `/orgs/${orgId}/analytics/practitioner${query}`, { token });
}

export async function getRevenue(h: Harness, orgId: string, token: string, query = '') {
  return api(h, 'GET', `/orgs/${orgId}/analytics/revenue${query}`, { token });
}

export async function getVertical(h: Harness, orgId: string, token: string, query = '') {
  return api(h, 'GET', `/orgs/${orgId}/analytics/vertical${query}`, { token });
}

export async function getComplianceSummary(h: Harness, orgId: string, token: string, query = '') {
  return api(h, 'GET', `/orgs/${orgId}/analytics/compliance-summary${query}`, { token });
}

export async function postExport(h: Harness, orgId: string, token: string, body: unknown) {
  // The export returns an artifact (text/bytes), not JSON — use fetch directly for raw text.
  const response = await fetch(`${h.baseUrl}/orgs/${orgId}/analytics/export`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, headers: response.headers };
}

// --- refresh ----------------------------------------------------------------

/** Invoke the analytics refresh directly (server-decided; no @Cron wait). */
export async function runRefresh(
  h: Harness,
): Promise<{ bucketsRefreshed: number; orgsRefreshed: number }> {
  const sweeper = h.app.get(AnalyticsRefreshSweeper);
  const result = await sweeper.refreshDue('MANUAL_TEST');
  return { bucketsRefreshed: result.bucketsRefreshed, orgsRefreshed: result.orgsRefreshed };
}

/**
 * Establish a watermark at "now" so a later runRefresh() only processes orgs whose source rows
 * change AFTER this call. Call this in beforeAll BEFORE seeding so the refresh is bounded to the
 * test's freshly-seeded org (the production-incremental behavior; the shared dev DB carries 19k+
 * pre-existing orgs that must not be recomputed every suite). Returns the watermark instant.
 */
export async function baselineWatermark(h: Harness): Promise<Date> {
  // Subtract a small margin so the freshly-seeded rows (updatedAt ≈ now) are strictly past it.
  const at = new Date(Date.now() - 2000);
  const sweeper = h.app.get(AnalyticsRefreshSweeper);
  await sweeper.seedWatermark(at);
  return at;
}

// --- direct-seed helpers -----------------------------------------------------

export interface SeededSession {
  meetingId: string;
  occurrenceId: string;
  mediaSessionId: string;
}

/**
 * Seed a meeting + ENDED occurrence + ended media session, hosted by `hostAccountId` (default the
 * org owner), on `day` (a Date — both startedAt and endedAt land on its UTC day). Returns the ids.
 */
export async function seedHeldSession(
  h: Harness,
  org: TestOrg,
  options: { day: Date; hostAccountId?: string; durationMin?: number } = { day: new Date() },
): Promise<SeededSession> {
  const host = options.hostAccountId ?? org.owner.accountId;
  const durationMin = options.durationMin ?? 30;
  const endedAt = options.day;
  const startedAt = new Date(endedAt.getTime() - durationMin * 60_000);

  const meeting = await h.prisma.meeting.create({
    data: {
      organizationId: org.orgId,
      type: 'SCHEDULED',
      status: 'ENDED',
      title: `Seeded ${randomUUID().slice(0, 8)}`,
      timezone: 'Asia/Kolkata',
      durationMinutes: durationMin,
      hostAccountId: host,
      createdByAccountId: host,
      startedAt,
      endedAt,
    },
  });
  const occurrence = await h.prisma.meetingOccurrence.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      startsAt: startedAt,
      durationMinutes: durationMin,
      timezone: 'Asia/Kolkata',
      status: 'ENDED',
      sequence: 0,
      startedAt,
      endedAt,
    },
  });
  const session = await h.prisma.mediaSession.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      occurrenceId: occurrence.id,
      roomName: `room-${randomUUID()}`,
      startedAt,
      endedAt,
    },
  });
  return { meetingId: meeting.id, occurrenceId: occurrence.id, mediaSessionId: session.id };
}

/** Seed a cancelled occurrence (for meeting.cancelled). */
export async function seedCancelledOccurrence(
  h: Harness,
  org: TestOrg,
  day: Date,
  hostAccountId?: string,
): Promise<void> {
  const host = hostAccountId ?? org.owner.accountId;
  const meeting = await h.prisma.meeting.create({
    data: {
      organizationId: org.orgId,
      type: 'SCHEDULED',
      status: 'CANCELLED',
      title: `Cancelled ${randomUUID().slice(0, 8)}`,
      timezone: 'Asia/Kolkata',
      durationMinutes: 30,
      hostAccountId: host,
      createdByAccountId: host,
      cancelledAt: day,
    },
  });
  await h.prisma.meetingOccurrence.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      startsAt: day,
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      status: 'CANCELLED',
      sequence: 0,
      cancelledAt: day,
    },
  });
}

/** Seed a participant media presence (a distinct identity → user.active / seat.activeUsed). */
export async function seedPresence(
  h: Harness,
  org: TestOrg,
  session: SeededSession,
  identityKey: string,
  joinedAt: Date,
): Promise<void> {
  await h.prisma.participantMediaState.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.mediaSessionId,
      resolvedIdentityKey: identityKey,
      displayName: identityKey,
      participantRole: 'PARTICIPANT',
      joinedAt,
    },
  });
}

/** Seed an attendance record with a given effective verdict. */
export async function seedAttendance(
  h: Harness,
  org: TestOrg,
  session: SeededSession,
  options: {
    identityKey: string;
    verdict: 'PRESENT' | 'PARTIAL' | 'ABSENT';
    firstJoinAt?: Date | null;
  },
): Promise<string> {
  const record = await h.prisma.vmAttendanceRecord.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.mediaSessionId,
      meetingId: session.meetingId,
      occurrenceId: session.occurrenceId,
      resolvedIdentityKey: options.identityKey,
      displayName: options.identityKey,
      derivedVerdict: options.verdict,
      correlationId: randomUUID(),
      ...(options.firstJoinAt !== undefined ? { firstJoinAt: options.firstJoinAt } : {}),
    },
  });
  return record.id;
}

/** Seed a lobby arrival (admitted or not) → inviteToJoin.rate. */
export async function seedArrival(
  h: Harness,
  org: TestOrg,
  session: SeededSession,
  options: { identityKey: string; admitted: boolean; day: Date },
): Promise<void> {
  // a LobbyRoom is required for the FK; create one per session lazily.
  const room = await h.prisma.lobbyRoom.upsert({
    where: { meetingId: session.meetingId },
    create: {
      organizationId: org.orgId,
      meetingId: session.meetingId,
      admissionPolicy: 'WAITING_ROOM',
    },
    update: {},
  });
  await h.prisma.lobbyArrival.create({
    data: {
      organizationId: org.orgId,
      lobbyRoomId: room.id,
      meetingId: session.meetingId,
      resolvedIdentityKey: options.identityKey,
      claimedDisplayName: options.identityKey,
      state: options.admitted ? 'ADMITTED' : 'WAITING',
      arrivedAt: options.day,
      ...(options.admitted ? { admittedAt: options.day } : {}),
    },
  });
}

/** Seed a FINALIZED recording on a session. */
export async function seedRecording(
  h: Harness,
  org: TestOrg,
  session: SeededSession,
  options: { durationMs?: number; stoppedAt: Date } = { stoppedAt: new Date() },
): Promise<void> {
  await h.prisma.vmRecording.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.mediaSessionId,
      meetingId: session.meetingId,
      status: 'FINALIZED',
      startedByActorType: 'ACCOUNT',
      startedByAccountId: org.owner.accountId,
      startedAt: new Date(options.stoppedAt.getTime() - (options.durationMs ?? 600_000)),
      stoppedAt: options.stoppedAt,
      durationMs: options.durationMs ?? 600_000,
      storageBackend: 'filesystem',
      storageKey: `seed/${randomUUID()}`,
      contentHash: 'a'.repeat(64),
      correlationId: randomUUID(),
    },
  });
}

/** Seed a certificate for a present attendance record. */
export async function seedCertificate(
  h: Harness,
  org: TestOrg,
  session: SeededSession,
  attendanceRecordId: string,
  options: { identityKey: string; issuedAt: Date },
): Promise<void> {
  await h.prisma.vmCertificate.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.mediaSessionId,
      meetingId: session.meetingId,
      attendanceRecordId,
      subjectKey: options.identityKey,
      subjectDisplayName: options.identityKey,
      criteriaMet: {},
      issuedAt: options.issuedAt,
      verifyTokenHash: randomUUID().replace(/-/g, ''),
      status: 'ISSUED',
      issuedByActorType: 'ACCOUNT',
      issuedByAccountId: org.owner.accountId,
      correlationId: randomUUID(),
    },
  });
}

/** Seed a subscription + active seat grant + invoice (revenue signals). */
export async function seedBilling(
  h: Harness,
  org: TestOrg,
  options: { seats: number; grantSeats?: number; invoiceTotalMinor: number; issuedAt: Date },
): Promise<void> {
  const subscription = await h.prisma.subscription.upsert({
    where: { organizationId: org.orgId },
    create: { organizationId: org.orgId, status: 'ACTIVE', seats: options.seats },
    update: { seats: options.seats, status: 'ACTIVE' },
  });
  if (options.grantSeats !== undefined && options.grantSeats > 0) {
    await h.prisma.vmSeatGrant.create({
      data: {
        organizationId: org.orgId,
        subscriptionId: subscription.id,
        type: 'TEMPORARY',
        status: 'ACTIVE',
        seats: options.grantSeats,
        grantedByAccountId: org.owner.accountId,
        correlationId: randomUUID(),
      },
    });
  }
  await h.prisma.invoice.create({
    data: {
      organizationId: org.orgId,
      subscriptionId: subscription.id,
      invoiceNumber: `INV-${randomUUID().slice(0, 12)}`,
      status: 'ISSUED',
      periodStart: new Date(options.issuedAt.getTime() - 30 * 86_400_000),
      periodEnd: options.issuedAt,
      subtotalMinor: options.invoiceTotalMinor,
      totalMinor: options.invoiceTotalMinor,
      issuedAt: options.issuedAt,
    },
  });
}

/** Seed a consent record (consent.currentRate). */
export async function seedConsent(
  h: Harness,
  org: TestOrg,
  options: { identityKey: string; decision: 'ACCEPT' | 'DECLINE' | 'WITHDRAW'; createdAt: Date },
): Promise<void> {
  // ConsentRecord requires a policy + version; seed minimal ones.
  const policy = await h.prisma.consentPolicy.create({
    data: {
      organizationId: org.orgId,
      key: `policy-${randomUUID().slice(0, 8)}`,
      vertical: 'THERAPY',
      name: 'Seed policy',
      status: 'ACTIVE',
      createdByAccountId: org.owner.accountId,
    },
  });
  const version = await h.prisma.consentPolicyVersion.create({
    data: {
      organizationId: org.orgId,
      policyId: policy.id,
      version: 1,
      effectiveFrom: new Date(options.createdAt.getTime() - 86_400_000),
      bodyI18nKey: 'consent.seed.body',
      acknowledgmentLabelI18nKey: 'consent.seed.ack',
      publishedByAccountId: org.owner.accountId,
    },
  });
  await h.prisma.vmConsentRecord.create({
    data: {
      organizationId: org.orgId,
      policyId: policy.id,
      policyVersionId: version.id,
      decision: options.decision,
      subjectType: 'ACCOUNT',
      subjectKey: options.identityKey,
      actorType: 'ACCOUNT',
      correlationId: randomUUID(),
      createdAt: options.createdAt,
    },
  });
}

/** Seed an ACTIVE meeting template fixing the org's vertical. */
export async function seedVertical(
  h: Harness,
  org: TestOrg,
  vertical: 'LEGAL' | 'THERAPY' | 'EDUCATION' | 'FITNESS',
): Promise<void> {
  await h.prisma.meetingTemplate.create({
    data: {
      organizationId: org.orgId,
      vertical,
      name: `${vertical}-${randomUUID().slice(0, 6)}`,
      status: 'ACTIVE',
      config: {},
      createdByAccountId: org.owner.accountId,
    },
  });
}

/** A YYYY-MM-DD day key for a Date (UTC). */
export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}
