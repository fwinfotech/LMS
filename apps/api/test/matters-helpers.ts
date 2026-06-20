import { randomUUID } from 'node:crypto';
import { api, type Harness, type TestOrg } from './helpers.js';

/**
 * Feature 036 matter/case-management test helpers. REST wrappers for the @OrgScoped surfaces +
 * small direct-seed helpers (meeting / media session / finalized recording / file + version) so
 * the sequence/append-only/certification proofs can stage rows without driving brittle full HTTP
 * flows. Every key is UNIQUE per call (randomUUID) — the shared DB is never reset.
 */

// --- REST wrappers -----------------------------------------------------------

export async function createMatter(
  h: Harness,
  orgId: string,
  token: string,
  body: { caseNumber?: string; title?: string } = {},
) {
  return api(h, 'POST', `/orgs/${orgId}/matters`, {
    token,
    body: {
      caseNumber: body.caseNumber ?? `CASE-${randomUUID().slice(0, 12)}`,
      title: body.title ?? `Matter ${randomUUID().slice(0, 8)}`,
    },
  });
}

export async function listMatters(h: Harness, orgId: string, token: string, query = '') {
  return api(h, 'GET', `/orgs/${orgId}/matters${query}`, { token });
}

export async function getMatter(h: Harness, orgId: string, token: string, id: string) {
  return api(h, 'GET', `/orgs/${orgId}/matters/${id}`, { token });
}

export async function updateMatter(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
  body: unknown,
) {
  return api(h, 'PATCH', `/orgs/${orgId}/matters/${id}`, { token, body });
}

export async function closeMatter(h: Harness, orgId: string, token: string, id: string) {
  return api(h, 'POST', `/orgs/${orgId}/matters/${id}/close`, { token, body: {} });
}

export async function listLinks(h: Harness, orgId: string, token: string, id: string) {
  return api(h, 'GET', `/orgs/${orgId}/matters/${id}/links`, { token });
}

export async function addLink(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
  body: { linkType: string; targetId: string },
) {
  return api(h, 'POST', `/orgs/${orgId}/matters/${id}/links`, { token, body });
}

export async function removeLink(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
  linkId: string,
) {
  return api(h, 'DELETE', `/orgs/${orgId}/matters/${id}/links/${linkId}`, { token });
}

export async function listExhibits(h: Harness, orgId: string, token: string, id: string) {
  return api(h, 'GET', `/orgs/${orgId}/matters/${id}/exhibits`, { token });
}

export async function introduceExhibit(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
  body: { sourceType: string; sourceId: string; title?: string },
) {
  return api(h, 'POST', `/orgs/${orgId}/matters/${id}/exhibits`, {
    token,
    body: { title: `Exhibit ${randomUUID().slice(0, 8)}`, ...body },
  });
}

export async function listCertifications(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
) {
  return api(h, 'GET', `/orgs/${orgId}/matters/${id}/certifications`, { token });
}

export async function certifyRecording(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
  body: { recordingId: string; statementRef?: string },
) {
  return api(h, 'POST', `/orgs/${orgId}/matters/${id}/certifications`, { token, body });
}

export async function bulkLegalHold(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
  body: unknown = {},
) {
  return api(h, 'POST', `/orgs/${orgId}/matters/${id}/legal-hold`, { token, body });
}

// --- direct-seed helpers -----------------------------------------------------

export interface SeededSession {
  meetingId: string;
  mediaSessionId: string;
}

/** Seed a meeting + an ended media session (a link target / legal-hold scope). */
export async function seedSession(h: Harness, org: TestOrg): Promise<SeededSession> {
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
      endedAt: new Date(),
    },
  });
  const session = await h.prisma.mediaSession.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      roomName: `room-${randomUUID()}`,
      startedAt: new Date(Date.now() - 30 * 60_000),
      endedAt: new Date(),
    },
  });
  return { meetingId: meeting.id, mediaSessionId: session.id };
}

/** Seed a FINALIZED recording on a session (with a contentHash). */
export async function seedFinalizedRecording(
  h: Harness,
  org: TestOrg,
  scope: SeededSession,
  options: { contentHash?: string; status?: string; integrityMismatch?: boolean } = {},
): Promise<{ id: string; contentHash: string }> {
  const contentHash = options.contentHash ?? randomUUID().replace(/-/g, '') + 'a'.repeat(32);
  const recording = await h.prisma.recording.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: scope.mediaSessionId,
      meetingId: scope.meetingId,
      status: (options.status ?? 'FINALIZED') as 'FINALIZED',
      startedByActorType: 'ACCOUNT',
      startedByAccountId: org.owner.accountId,
      stoppedByActorType: 'ACCOUNT',
      stoppedByAccountId: org.owner.accountId,
      stoppedAt: new Date(),
      storageBackend: 'filesystem',
      storageKey: `seed/${randomUUID()}`,
      sizeBytes: 1024,
      contentHash: options.status === 'ACTIVE' ? null : contentHash,
      ...(options.integrityMismatch === true ? { integrityMismatch: true } : {}),
      correlationId: randomUUID(),
    },
  });
  return { id: recording.id, contentHash };
}

/** Seed an ACTIVE file (no contentHash) on a meeting (a link/exhibit/hold target). File.meetingId
 * is required — when no meetingId is supplied a fresh seeded session's meeting is used. */
export async function seedFile(
  h: Harness,
  org: TestOrg,
  meetingId?: string,
  options: { withVersionHash?: string } = {},
): Promise<{ id: string; contentHash: string | null }> {
  const resolvedMeetingId = meetingId ?? (await seedSession(h, org)).meetingId;
  const file = await h.prisma.file.create({
    data: {
      organizationId: org.orgId,
      meetingId: resolvedMeetingId,
      ownerActorType: 'ACCOUNT',
      ownerAccountId: org.owner.accountId,
      displayName: `doc-${randomUUID().slice(0, 8)}.pdf`,
      declaredType: 'application/pdf',
      lifecycleState: 'ACTIVE',
      correlationId: randomUUID(),
    },
  });
  if (options.withVersionHash !== undefined) {
    const version = await h.prisma.fileVersion.create({
      data: {
        organizationId: org.orgId,
        fileId: file.id,
        versionSequence: 1,
        createdByActorType: 'ACCOUNT',
        createdByAccountId: org.owner.accountId,
        declaredType: 'application/pdf',
        sizeBytes: 1024,
        storageBackend: 'filesystem',
        storageKey: `seed/${randomUUID()}`,
        contentHash: options.withVersionHash,
        scanStatus: 'PASSED',
        correlationId: randomUUID(),
      },
    });
    await h.prisma.file.update({
      where: { id: file.id },
      data: { currentVersionId: version.id },
    });
    return { id: file.id, contentHash: options.withVersionHash };
  }
  return { id: file.id, contentHash: null };
}
