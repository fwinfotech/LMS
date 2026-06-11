import { api, type Harness } from './helpers.js';
import type { CreatedMeeting } from './media-helpers.js';

/**
 * Feature 006 chat REST helpers (the 004/005 media-helpers pattern). All chat
 * surfaces are PUBLIC token-in-handler except the @OrgScoped export. The session
 * token is sent in the body for POST/PUT/DELETE and as a Bearer for GET reads.
 */

export async function postRoomMessage(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  body: { body?: string; fileRef?: string },
) {
  return api(h, 'POST', `/session/${meetingId}/chat/messages`, {
    body: { sessionToken, ...body },
  });
}

export async function postAnnouncement(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  body: string,
) {
  return api(h, 'POST', `/session/${meetingId}/chat/announcements`, {
    body: { sessionToken, body },
  });
}

export async function postPrivate(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  recipientParticipantIds: string[],
  body: { body?: string; fileRef?: string },
) {
  return api(h, 'POST', `/session/${meetingId}/chat/private`, {
    body: { sessionToken, recipientParticipantIds, ...body },
  });
}

export async function getChatHistory(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  query: { scope?: string; before?: string; limit?: number } = {},
) {
  const params = new URLSearchParams();
  if (query.scope !== undefined) params.set('scope', query.scope);
  if (query.before !== undefined) params.set('before', query.before);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return api(
    h,
    'GET',
    `/session/${meetingId}/chat${qs.length > 0 ? `?${qs}` : ''}`,
    { token: sessionToken },
  );
}

export async function setChatPolicy(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  body: {
    announceMode?: 'HOST_ONLY' | 'HOST_AND_ASSISTANT';
    allowHostParticipantPrivate?: boolean;
    allowAssistantParticipantPrivate?: boolean;
  },
) {
  return api(h, 'PUT', `/session/${meetingId}/chat/policy`, {
    body: { sessionToken, ...body },
  });
}

export async function pinMessage(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  messageId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/chat/pin`, {
    body: { sessionToken, messageId },
  });
}

export async function unpinMessage(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'DELETE', `/session/${meetingId}/chat/pin`, {
    body: { sessionToken },
  });
}

export async function getStaffConfig(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'GET', `/session/${meetingId}/chat/staff`, {
    token: sessionToken,
  });
}

export async function deleteMessage(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  messageId: string,
  body: { reason?: string; hard?: boolean } = {},
) {
  return api(
    h,
    'POST',
    `/session/${meetingId}/chat/messages/${messageId}/delete`,
    { body: { sessionToken, ...body } },
  );
}

export async function exportChat(
  h: Harness,
  orgId: string,
  meetingId: string,
  token: string,
) {
  return api(h, 'GET', `/orgs/${orgId}/session/${meetingId}/chat/export`, {
    token,
  });
}

/**
 * Promote a connected participant to the ASSISTANT (OBSERVER) media role directly
 * at the DB layer so the role-pair matrix can be exercised without the full 003
 * assistant-admission flow (the resolved chat role maps OBSERVER → ASSISTANT).
 */
export async function makeAssistant(
  h: Harness,
  meeting: CreatedMeeting,
  participantId: string,
): Promise<void> {
  await h.prisma.participantMediaState.update({
    where: { id: participantId },
    data: { participantRole: 'OBSERVER' },
  });
  void meeting;
}

/** End the session + meeting so terminal-state paths can be exercised. */
export async function endSession(
  h: Harness,
  meeting: CreatedMeeting,
): Promise<void> {
  await h.prisma.mediaSession.updateMany({
    where: { meetingId: meeting.id },
    data: { endedAt: new Date() },
  });
}
