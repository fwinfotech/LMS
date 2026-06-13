import { randomUUID } from 'node:crypto';
import { api, type Harness, type TestOrg } from './helpers.js';

/**
 * Feature 014 admin-console test helpers. REST wrappers for the owned surfaces + small
 * direct-seed helpers (meeting / media session / finalized recording / file / chat
 * message) so the retention-seam + legal-hold proofs can stage rows without driving the
 * brittle full media-join HTTP flow.
 */

// --- REST wrappers (the @OrgScoped admin surfaces) ---------------------------

export async function getMeetingDefaults(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/admin/meeting-defaults`, { token });
}

export async function putMeetingDefaults(
  h: Harness,
  orgId: string,
  token: string,
  body: unknown,
) {
  return api(h, 'PUT', `/orgs/${orgId}/admin/meeting-defaults`, { token, body });
}

export async function getRetention(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/admin/retention`, { token });
}

export async function putRetention(
  h: Harness,
  orgId: string,
  token: string,
  dataClass: string,
  body: unknown,
) {
  return api(h, 'PUT', `/orgs/${orgId}/admin/retention/${dataClass}`, { token, body });
}

export async function listLegalHolds(
  h: Harness,
  orgId: string,
  token: string,
  query = '',
) {
  return api(h, 'GET', `/orgs/${orgId}/admin/legal-holds${query}`, { token });
}

export async function placeLegalHold(
  h: Harness,
  orgId: string,
  token: string,
  body: unknown,
) {
  return api(h, 'POST', `/orgs/${orgId}/admin/legal-holds`, { token, body });
}

export async function liftLegalHold(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
  body: unknown = {},
) {
  return api(h, 'POST', `/orgs/${orgId}/admin/legal-holds/${id}/lift`, { token, body });
}

export async function getDiagnosticsHealth(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/admin/diagnostics/health`, { token });
}

export async function getDiagnosticsTimeline(
  h: Harness,
  orgId: string,
  token: string,
  sessionRef: string,
  query = '',
) {
  return api(
    h,
    'GET',
    `/orgs/${orgId}/admin/diagnostics/sessions/${sessionRef}/timeline${query}`,
    { token },
  );
}

export async function getDashboard(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/admin/dashboard`, { token });
}

export async function getCompliance(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/admin/compliance`, { token });
}

// --- direct-seed helpers -----------------------------------------------------

export interface SeededMeeting {
  meetingId: string;
  mediaSessionId: string;
}

/** Seed a meeting + an ended media session (the retention/legal-hold scope target). */
export async function seedEndedSession(
  h: Harness,
  org: TestOrg,
  endedAt: Date,
): Promise<SeededMeeting> {
  const meeting = await h.prisma.meeting.create({
    data: {
      organizationId: org.orgId,
      type: 'SCHEDULED',
      status: 'ENDED',
      title: `Seeded ${randomUUID().slice(0, 8)}`,
      timezone: 'Asia/Kolkata',
      durationMinutes: 30,
      hostAccountId: org.owner.accountId,
      createdByAccountId: org.owner.accountId,
      endedAt,
    },
  });
  const session = await h.prisma.mediaSession.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      roomName: `room-${randomUUID()}`,
      startedAt: new Date(endedAt.getTime() - 30 * 60_000),
      endedAt,
    },
  });
  return { meetingId: meeting.id, mediaSessionId: session.id };
}

/** Seed a FINALIZED recording on a session (optionally pre-due). */
export async function seedFinalizedRecording(
  h: Harness,
  org: TestOrg,
  scope: SeededMeeting,
  options: { retentionDueAt?: Date | null; legalHold?: boolean } = {},
): Promise<string> {
  const recording = await h.prisma.recording.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: scope.mediaSessionId,
      meetingId: scope.meetingId,
      status: 'FINALIZED',
      startedByActorType: 'ACCOUNT',
      startedByAccountId: org.owner.accountId,
      stoppedByActorType: 'ACCOUNT',
      stoppedByAccountId: org.owner.accountId,
      stoppedAt: new Date(),
      storageBackend: 'filesystem',
      storageKey: `seed/${randomUUID()}`,
      sizeBytes: 1024,
      contentHash: 'a'.repeat(64),
      retentionPolicyApplied: 'default',
      ...(options.retentionDueAt !== undefined
        ? { retentionDueAt: options.retentionDueAt }
        : {}),
      ...(options.legalHold !== undefined ? { legalHold: options.legalHold } : {}),
      correlationId: randomUUID(),
    },
  });
  return recording.id;
}

/** Seed an ACTIVE file linked to a meeting (the FILE legal-hold scope target). */
export async function seedFile(
  h: Harness,
  org: TestOrg,
  meetingId: string,
  options: { createdAt?: Date; expiresAt?: Date | null } = {},
): Promise<string> {
  const file = await h.prisma.file.create({
    data: {
      organizationId: org.orgId,
      meetingId,
      ownerActorType: 'ACCOUNT',
      ownerAccountId: org.owner.accountId,
      displayName: `doc-${randomUUID().slice(0, 8)}.pdf`,
      declaredType: 'application/pdf',
      lifecycleState: 'ACTIVE',
      correlationId: randomUUID(),
      ...(options.expiresAt != null ? { expiresAt: options.expiresAt } : {}),
      ...(options.createdAt !== undefined ? { createdAt: options.createdAt } : {}),
    },
  });
  return file.id;
}
