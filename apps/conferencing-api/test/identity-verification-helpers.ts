import type { Harness, TestOrg } from './helpers.js';
import { api } from './helpers.js';
import { createWaitingRoomMeeting } from './lobby-helpers.js';
import { admittedParticipant } from './media-helpers.js';
import type { CreatedMeeting } from './meetings-helpers.js';

/**
 * Feature 029 — create a meeting that REQUIRES identity verification: an OPEN-policy meeting
 * (auto-admit) that declares an IDENTITY_CHECK required step (the 011 enforcement state). The
 * seed therapy template carries only INTAKE + CONSENT, so the headline NO-ADMIT invariant is
 * proven on a meeting we explicitly give an IDENTITY_CHECK step (the spec's instruction when the
 * seed lacks it). Mirrors createConsentGatedMeeting (consent-helpers).
 */
export async function createIdentityGatedMeeting(
  h: Harness,
  org: TestOrg,
  ownerToken: string,
): Promise<CreatedMeeting> {
  const meeting = await createWaitingRoomMeeting(h, org, ownerToken, {
    admissionPolicy: 'OPEN',
  });
  await h.prisma.meeting.update({
    where: { id: meeting.id },
    data: { requiredSteps: ['IDENTITY_CHECK'] },
  });
  await h.prisma.meetingRequiredStep.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      stepType: 'IDENTITY_CHECK',
      status: 'PENDING',
      correlationId: 'identity-seed',
    },
  });
  return meeting;
}

/** Admit a participant into a meeting → returns the guest_session token (OPEN auto-admit). */
export async function admittedIdentityParticipant(
  h: Harness,
  meeting: CreatedMeeting,
  displayName = 'Tele-law Party',
): Promise<string> {
  const { participantSession, beginArrival } = await import('./lobby-helpers.js');
  const sessionToken = await participantSession(h, meeting, displayName);
  const arrival = await beginArrival(h, sessionToken);
  if (arrival.status !== 201) {
    throw new Error(`begin arrival failed: ${arrival.status} ${JSON.stringify(arrival.body)}`);
  }
  return sessionToken;
}

// --- identity REST helpers ---------------------------------------------------

export async function verifyIdentity(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  challenge?: string,
) {
  return api(h, 'POST', `/session/${meetingId}/identity/verify`, {
    body: { sessionToken, ...(challenge !== undefined ? { challenge } : {}) },
  });
}

export async function identityStatus(h: Harness, sessionToken: string, meetingId: string) {
  return api(h, 'GET', `/session/${meetingId}/identity/status`, { token: sessionToken });
}

export async function listIdentityVerifications(
  h: Harness,
  org: TestOrg,
  meetingId: string,
  token: string,
) {
  return api(h, 'GET', `/orgs/${org.orgId}/meetings/${meetingId}/identity-verifications`, {
    token,
  });
}

export { admittedParticipant };
export type { CreatedMeeting };
