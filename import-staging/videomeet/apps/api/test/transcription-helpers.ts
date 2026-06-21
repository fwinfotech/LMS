import type { Harness, TestOrg } from './helpers.js';
import { api } from './helpers.js';
import { connectedHost } from './media-helpers.js';
import { createConsentPolicy } from './consent-helpers.js';

/**
 * Feature 033 — AI-transcription test helpers. Mirror the recording-consent-gate helpers: a
 * connected host + a directly-seeded CONNECTED non-host participant (the AI-consent data
 * principal), with the meeting linked to a DISTINCT `ai.consentNoticeKey` snapshot path so the
 * AI gate (AI-opt-in default-deny) governs.
 */

export interface AiGatedMeeting {
  host: { meeting: { id: string }; hostToken: string };
  sessionId: string;
  participantSubjectKey: string;
}

/**
 * A connected host + a connected unconsented participant, the meeting linked to an
 * `ai.consentNoticeKey` (DISTINCT from any recording key). The participant has NOT accepted any
 * AI consent yet (the AI-opt-in default-deny scenario).
 */
export async function aiGatedMeetingWithUnconsentedParticipant(
  h: Harness,
  org: TestOrg,
  ownerToken: string,
  aiConsentKey: string,
  subjectSuffix: string,
  vertical: 'THERAPY' | 'EDUCATION' | 'LEGAL' | 'FITNESS' = 'THERAPY',
): Promise<AiGatedMeeting> {
  const host = await connectedHost(h, org, ownerToken);
  await h.prisma.meeting.update({
    where: { id: host.meeting.id },
    data: {
      appliedTemplateConfig: {
        // The DISTINCT AI path — NOT recording.consentNoticeKey (FR-002).
        ai: { consentNoticeKey: aiConsentKey },
        vertical,
      },
    },
  });
  const session = await h.prisma.mediaSession.findFirstOrThrow({
    where: { meetingId: host.meeting.id },
  });
  const subjectKey = `guest:${subjectSuffix}`;
  await h.prisma.participantMediaState.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.id,
      resolvedIdentityKey: subjectKey,
      guestIdentityId: null,
      displayName: 'AI Client',
      participantRole: 'PARTICIPANT',
      connectionState: 'CONNECTED',
    },
  });
  return { host, sessionId: session.id, participantSubjectKey: subjectKey };
}

/** Seed an ACCEPT consent record for the seeded participant against the AI policy version. */
export async function seedAiConsentAccept(
  h: Harness,
  orgId: string,
  policyId: string,
  policyVersionId: string,
  subjectSuffix: string,
  meetingId: string,
): Promise<void> {
  await h.prisma.consentRecord.create({
    data: {
      organizationId: orgId,
      policyId,
      policyVersionId,
      decision: 'ACCEPT',
      subjectType: 'GUEST',
      subjectGuestId: subjectSuffix,
      subjectKey: `guest:${subjectSuffix}`,
      actorType: 'GUEST',
      actorGuestId: subjectSuffix,
      meetingId,
      correlationId: 'ai-accept',
    },
  });
}

/** Seed a later WITHDRAW (the withdraw-after-transcript scenario, FR-007). */
export async function seedAiConsentWithdraw(
  h: Harness,
  orgId: string,
  policyId: string,
  policyVersionId: string,
  subjectSuffix: string,
  meetingId: string,
): Promise<void> {
  await h.prisma.consentRecord.create({
    data: {
      organizationId: orgId,
      policyId,
      policyVersionId,
      decision: 'WITHDRAW',
      subjectType: 'GUEST',
      subjectGuestId: subjectSuffix,
      subjectKey: `guest:${subjectSuffix}`,
      actorType: 'GUEST',
      actorGuestId: subjectSuffix,
      meetingId,
      correlationId: 'ai-withdraw',
    },
  });
}

/** Author an AI-consent policy (PARTICIPANT audience) and return its id + v1 id. */
export async function createAiConsentPolicy(
  h: Harness,
  org: TestOrg,
  token: string,
  key: string,
): Promise<{ policyId: string; versionId: string }> {
  const created = await createConsentPolicy(h, org, token, {
    key,
    audienceRole: 'PARTICIPANT',
    vertical: 'THERAPY',
  });
  const policyId = created.body['id'] as string;
  const versionId = (created.body['versions'] as { id: string }[])[0]!.id;
  return { policyId, versionId };
}

// --- transcription REST helpers ----------------------------------------------

export function startTranscription(h: Harness, hostToken: string, meetingId: string) {
  return api(h, 'POST', `/session/${meetingId}/transcription/start`, {
    body: { sessionToken: hostToken },
  });
}

export function stopTranscription(h: Harness, hostToken: string, meetingId: string) {
  return api(h, 'POST', `/session/${meetingId}/transcription/stop`, {
    body: { sessionToken: hostToken },
  });
}

export function generateSummary(
  h: Harness,
  hostToken: string,
  meetingId: string,
  summaryType?: 'GENERIC' | 'SOAP_NOTE',
) {
  return api(h, 'POST', `/session/${meetingId}/transcription/summary`, {
    body: { sessionToken: hostToken, ...(summaryType !== undefined ? { summaryType } : {}) },
  });
}

export function getTranscriptionState(h: Harness, hostToken: string, meetingId: string) {
  return api(h, 'GET', `/session/${meetingId}/transcription/state`, { token: hostToken });
}

export function adminListTranscriptions(
  h: Harness,
  orgId: string,
  token: string,
  meetingId?: string,
) {
  const q = meetingId !== undefined ? `?meetingId=${meetingId}` : '';
  return api(h, 'GET', `/orgs/${orgId}/transcriptions${q}`, { token });
}

export function adminReadTranscript(
  h: Harness,
  orgId: string,
  token: string,
  transcriptionSessionId: string,
) {
  return api(
    h,
    'GET',
    `/orgs/${orgId}/transcriptions/${transcriptionSessionId}/transcript`,
    { token },
  );
}

export function adminReadSummary(
  h: Harness,
  orgId: string,
  token: string,
  summaryId: string,
) {
  return api(h, 'GET', `/orgs/${orgId}/transcriptions/summaries/${summaryId}`, {
    token,
  });
}
