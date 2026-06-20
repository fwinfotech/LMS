import { api, type Harness, type TestOrg } from './helpers.js';

/**
 * Feature 027 — REST helpers for the in-meeting moderation surfaces (US1/US2/US3).
 * Mirror the feature-005 screen-share helpers in media-helpers.ts (the @Public
 * session-token-in-body pattern + the @OrgScoped staff read).
 */

// --- US1: force-mute / unmute / eject ----------------------------------------

export async function forceMute(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  participantId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/moderation/force-mute`, {
    body: { sessionToken, participantId },
  });
}

export async function unmuteParticipant(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  participantId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/moderation/unmute`, {
    body: { sessionToken, participantId },
  });
}

export async function ejectParticipant(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  participantId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/moderation/eject`, {
    body: { sessionToken, participantId },
  });
}

// --- US2: hand-raise queue ---------------------------------------------------

export async function getHandRaiseQueue(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'GET', `/session/${meetingId}/hand-raises`, { token: sessionToken });
}

export async function raiseHand(h: Harness, sessionToken: string, meetingId: string) {
  return api(h, 'POST', `/session/${meetingId}/hand-raises`, {
    body: { sessionToken },
  });
}

export async function decideHandRaise(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  handRaiseId: string,
  decision: 'ACKNOWLEDGE' | 'DISMISS',
) {
  return api(h, 'POST', `/session/${meetingId}/hand-raises/${handRaiseId}/decision`, {
    body: { sessionToken, decision },
  });
}

export async function lowerHand(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  handRaiseId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/hand-raises/${handRaiseId}/lower`, {
    body: { sessionToken },
  });
}

// --- US3: abuse reporting ----------------------------------------------------

export async function fileAbuseReport(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  input: { category: string; reportedParticipantId?: string; note?: string },
) {
  return api(h, 'POST', `/session/${meetingId}/abuse-reports`, {
    body: { sessionToken, ...input },
  });
}

export async function listAbuseReports(
  h: Harness,
  org: TestOrg,
  token: string,
  meetingId?: string,
) {
  const qs = meetingId !== undefined ? `?meetingId=${meetingId}` : '';
  return api(h, 'GET', `/orgs/${org.orgId}/abuse-reports${qs}`, { token });
}

export async function reviewAbuseReport(
  h: Harness,
  org: TestOrg,
  token: string,
  reportId: string,
  decision: 'REVIEW' | 'RESOLVE' | 'DISMISS',
) {
  return api(h, 'POST', `/orgs/${org.orgId}/abuse-reports/${reportId}/review`, {
    token,
    body: { decision },
  });
}
